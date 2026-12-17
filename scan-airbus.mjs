import fs from "node:fs";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";
const DEPARTURES_URL = "https://opensky-network.org/api/flights/departure";
const AIRCRAFT_FLIGHTS_URL = "https://opensky-network.org/api/flights/aircraft";
const HEXDB_URL = "https://hexdb.io/api/v1/aircraft";
const BSKY_FEED_URL = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed";
const OUTPUT_FILE = "deliveries-december.json";
const PLANNED_FILE = "planned-flights.json"; // watchlist : 1ers vols planifiés
// ICAO24 à ignorer (faux positifs : véhicules, jets privés...), séparés par des virgules
const IGNORED_ICAO24 = new Set(String(process.env.IGNORED_ICAO24 || "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean));

const STATUS_FERRY_INCOMING = "Fery Flight Incoming";

const BASELINE_BEFORE_DEC = 709;
const ANNUAL_TARGET = 870;
const DEC_START_ISO = "2026-12-01T00:00:00.000Z";

// Juste après la dernière livraison incluse (C-FHPH, 2026-12-16T21:35:17Z)
const NEW_DELIVERY_START_ISO = process.env.NEW_DELIVERY_START_ISO || "2026-12-16T21:36:00.000Z";

function envInt(name, fallback, min = 0) {
  const n = Number(process.env[name] ?? fallback);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

const DAILY_REQUEST_LIMIT = 4000;
const DAILY_SAFE_CAP = 3900;
const MIN_REMAINING_CREDITS = envInt("MIN_REMAINING_CREDITS", 200, 0);
const MAX_HISTORY_CHECKS_PER_RUN = envInt("MAX_HISTORY_CHECKS_PER_RUN", 50, 0);
const DEPARTURE_LOOKBACK_HOURS = envInt("DEPARTURE_LOOKBACK_HOURS", 48, 1);
const DEPARTURE_LOOKBACK_SEC = DEPARTURE_LOOKBACK_HOURS * 3600;
const HISTORY_LOOKBACK_DAYS = envInt("HISTORY_LOOKBACK_DAYS", 29, 1); // < 30 j OpenSky
const HISTORY_LOOKBACK_SEC = HISTORY_LOOKBACK_DAYS * 86400;

const ENABLE_BSKY_SYNC = process.env.ENABLE_BSKY_SYNC !== "false";
const ENABLE_LIVE_RADAR = process.env.ENABLE_LIVE_RADAR !== "false";

// 5 sites d'assemblage / livraison Airbus (boîte XFW resserrée sur EDHI pour exclure EDDH)
const AIRBUS_SITES = [
  { code: "TLS", icao: "LFBO", label: "Toulouse", lamin: 43.45, lomin: 1.15, lamax: 43.80, lomax: 1.60 },
  { code: "XFW", icao: "EDHI", label: "Hambourg-Finkenwerder", lamin: 53.50, lomin: 9.75, lamax: 53.57, lomax: 9.92 },
  { code: "YMX", icao: "CYMX", label: "Mirabel", lamin: 45.55, lomin: -74.20, lamax: 45.85, lomax: -73.85 },
  { code: "TSN", icao: "ZBTJ", label: "Tianjin", lamin: 38.95, lomin: 117.15, lamax: 39.30, lomax: 117.60 },
  { code: "BFM", icao: "KBFM", label: "Mobile", lamin: 30.50, lomin: -88.25, lamax: 30.80, lomax: -87.90 },
];

// Base des 40 livraisons confirmées du 01/12 au 16/12/2026
const INITIAL_DEC_DELIVERIES = {
  "REG-C-FHPH": {
    key: "REG-C-FHPH",
    msn: "—",
    type: "A220-300",
    registrations: "C-FHPH",
    airline: "Air Canada",
    route: "YMX → Air Canada",
    deliveredAt: "2026-12-16T21:35:17.000Z",
    summary: "A220-300 (C-FHPH) · YMX → Air Canada",
  },
  "REG-A6-LRO": {
    key: "REG-A6-LRO",
    msn: "—",
    type: "A321NX(LR)",
    registrations: "A6-LRO",
    airline: "Etihad Airways",
    route: "XFW → Etihad Airways",
    deliveredAt: "2026-12-16T20:23:31.000Z",
    summary: "A321NX(LR) (A6-LRO) · XFW → Etihad Airways",
  },
  "REG-CS-TUT": {
    key: "REG-CS-TUT",
    msn: "—",
    type: "A330-900",
    registrations: "CS-TUT",
    airline: "TAP Air Portugal",
    route: "TLS → TAP Air Portugal",
    deliveredAt: "2026-12-16T18:05:14.000Z",
    summary: "A330-900 (CS-TUT) · TLS → TAP Air Portugal",
  },
  "REG-CC-DOE": {
    key: "REG-CC-DOE",
    msn: "—",
    type: "A320N",
    registrations: "CC-DOE",
    airline: "JetSMART",
    route: "BFM → JetSMART",
    deliveredAt: "2026-12-16T16:56:08.000Z",
    summary: "A320N (CC-DOE) · BFM → JetSMART",
  },
  "REG-A7-AJH": {
    key: "REG-A7-AJH",
    msn: "—",
    type: "A321NY(XLR)",
    registrations: "A7-AJH",
    airline: "Qatar Airways",
    route: "TLS → Qatar Airways",
    deliveredAt: "2026-12-15T22:43:46.000Z",
    summary: "A321NY(XLR) (A7-AJH) · TLS → Qatar Airways",
  },
  "REG-A6-EJF": {
    key: "REG-A6-EJF",
    msn: "—",
    type: "A320N",
    registrations: "A6-EJF",
    airline: "Etihad Airways",
    route: "TLS → Etihad Airways",
    deliveredAt: "2026-12-15T22:42:08.000Z",
    summary: "A320N (A6-EJF) · TLS → Etihad Airways",
  },
  "REG-9M-MNR": {
    key: "REG-9M-MNR",
    msn: "—",
    type: "A330-900",
    registrations: "9M-MNR",
    airline: "Malaysia Airlines",
    route: "TLS → Malaysia Airlines",
    deliveredAt: "2026-12-15T17:11:17.000Z",
    summary: "A330-900 (9M-MNR) · TLS → Malaysia Airlines",
  },
  "REG-B-KKT": {
    key: "REG-B-KKT",
    msn: "—",
    type: "A321NX",
    registrations: "B-KKT",
    airline: "Hong Kong Express",
    route: "TLS → Hong Kong Express",
    deliveredAt: "2026-12-15T12:22:54.000Z",
    summary: "A321NX (B-KKT) · TLS → Hong Kong Express",
  },
  "REG-N74756": {
    key: "REG-N74756",
    msn: "—",
    type: "A321NX",
    registrations: "N74756",
    airline: "United Airlines",
    route: "TLS → United Airlines",
    deliveredAt: "2026-12-14T15:35:42.000Z",
    summary: "A321NX (N74756) · TLS → United Airlines",
  },
  "REG-HB-IFB": {
    key: "REG-HB-IFB",
    msn: "—",
    type: "A350-900",
    registrations: "HB-IFB",
    airline: "Swiss",
    route: "TLS → Swiss",
    deliveredAt: "2026-12-14T15:33:04.000Z",
    summary: "A350-900 (HB-IFB) · TLS → Swiss",
  },
  "REG-HZ-RXFA": {
    key: "REG-HZ-RXFA",
    msn: "—",
    type: "A321NX",
    registrations: "HZ-RXFA",
    airline: "Riyadh Air",
    route: "XFW → Riyadh Air",
    deliveredAt: "2026-12-14T11:31:04.000Z",
    summary: "A321NX (HZ-RXFA) · XFW → Riyadh Air",
  },
  "REG-B-32UD": {
    key: "REG-B-32UD",
    msn: "—",
    type: "A320N",
    registrations: "B-32UD",
    airline: "China Express Airlines",
    route: "TLS → China Express Airlines",
    deliveredAt: "2026-12-13T13:48:06.000Z",
    summary: "A320N (B-32UD) · TLS → China Express Airlines",
  },
  "REG-B-32T1": {
    key: "REG-B-32T1",
    msn: "—",
    type: "A320N",
    registrations: "B-32T1",
    airline: "China Express Airlines",
    route: "TLS → China Express Airlines",
    deliveredAt: "2026-12-13T13:47:33.000Z",
    summary: "A320N (B-32T1) · TLS → China Express Airlines",
  },
  "REG-C-GXBS": {
    key: "REG-C-GXBS",
    msn: "—",
    type: "A321NY(XLR)",
    registrations: "C-GXBS",
    airline: "Air Canada",
    route: "XFW → Air Canada",
    deliveredAt: "2026-12-12T13:24:28.000Z",
    summary: "A321NY(XLR) (C-GXBS) · XFW → Air Canada",
  },
  "REG-VT-NHY": {
    key: "REG-VT-NHY",
    msn: "—",
    type: "A321NX",
    registrations: "VT-NHY",
    airline: "IndiGo",
    route: "XFW → IndiGo",
    deliveredAt: "2026-12-12T13:22:01.000Z",
    summary: "A321NX (VT-NHY) · XFW → IndiGo",
  },
  "REG-PR-ANR": {
    key: "REG-PR-ANR",
    msn: "—",
    type: "A330-900",
    registrations: "PR-ANR",
    airline: "Azul",
    route: "TLS → Azul",
    deliveredAt: "2026-12-12T13:21:18.000Z",
    summary: "A330-900 (PR-ANR) · TLS → Azul",
  },
  "REG-N3327J": {
    key: "REG-N3327J",
    msn: "—",
    type: "A220-300",
    registrations: "N3327J",
    airline: "JetBlue",
    route: "BFM → JetBlue",
    deliveredAt: "2026-12-11T22:01:31.000Z",
    summary: "A220-300 (N3327J) · BFM → JetBlue",
  },
  "REG-TC-LRM": {
    key: "REG-TC-LRM",
    msn: "—",
    type: "A321NX",
    registrations: "TC-LRM",
    airline: "Turkish Airlines",
    route: "XFW → Turkish Airlines",
    deliveredAt: "2026-12-11T19:28:45.000Z",
    summary: "A321NX (TC-LRM) · XFW → Turkish Airlines",
  },
  "REG-B-32UH": {
    key: "REG-B-32UH",
    msn: "—",
    type: "A320N",
    registrations: "B-32UH",
    airline: "Colorful Guizhou Airlines",
    route: "TLS → Colorful Guizhou Airlines",
    deliveredAt: "2026-12-11T19:03:49.000Z",
    summary: "A320N (B-32UH) · TLS → Colorful Guizhou Airlines",
  },
  "REG-CS-TVU": {
    key: "REG-CS-TVU",
    msn: "—",
    type: "A320N",
    registrations: "CS-TVU",
    airline: "TAP Air Portugal",
    route: "XFW → TAP Air Portugal",
    deliveredAt: "2026-12-11T19:03:14.000Z",
    summary: "A320N (CS-TVU) · XFW → TAP Air Portugal",
  },
  "REG-OH-LWU": {
    key: "REG-OH-LWU",
    msn: "—",
    type: "A350-900",
    registrations: "OH-LWU",
    airline: "Finnair",
    route: "TLS → Finnair",
    deliveredAt: "2026-12-11T16:17:32.000Z",
    summary: "A350-900 (OH-LWU) · TLS → Finnair",
  },
  "REG-OD-MEH": {
    key: "REG-OD-MEH",
    msn: "—",
    type: "A330-900",
    registrations: "OD-MEH",
    airline: "MEA",
    route: "TLS → MEA",
    deliveredAt: "2026-12-11T14:43:45.000Z",
    summary: "A330-900 (OD-MEH) · TLS → MEA",
  },
  "REG-9K-CBM": {
    key: "REG-9K-CBM",
    msn: "—",
    type: "A320N",
    registrations: "9K-CBM",
    airline: "Jazeera Airways",
    route: "TLS → Jazeera Airways",
    deliveredAt: "2026-12-11T13:37:12.000Z",
    summary: "A320N (9K-CBM) · TLS → Jazeera Airways",
  },
  "REG-N74755": {
    key: "REG-N74755",
    msn: "—",
    type: "A321NX",
    registrations: "N74755",
    airline: "United Airlines",
    route: "TLS → United Airlines",
    deliveredAt: "2026-12-11T11:39:24.000Z",
    summary: "A321NX (N74755) · TLS → United Airlines",
  },
  "REG-N310NY": {
    key: "REG-N310NY",
    msn: "—",
    type: "A321NY(XLR)",
    registrations: "N310NY",
    airline: "American Airlines",
    route: "XFW → American Airlines",
    deliveredAt: "2026-12-11T11:38:50.000Z",
    summary: "A321NY(XLR) (N310NY) · XFW → American Airlines",
  },
  "REG-AP-PAU": {
    key: "REG-AP-PAU",
    msn: "—",
    type: "A320N",
    registrations: "AP-PAU",
    airline: "airblue",
    route: "TLS → airblue",
    deliveredAt: "2026-12-11T01:17:21.000Z",
    summary: "A320N (AP-PAU) · TLS → airblue",
  },
  "REG-VH-X4T": {
    key: "REG-VH-X4T",
    msn: "—",
    type: "A220-300",
    registrations: "VH-X4T",
    airline: "QantasLink",
    route: "YMX → QantasLink",
    deliveredAt: "2026-12-11T01:15:17.000Z",
    summary: "A220-300 (VH-X4T) · YMX → QantasLink",
  },
  "REG-HL8777": {
    key: "REG-HL8777",
    msn: "—",
    type: "A321NX",
    registrations: "HL8777",
    airline: "Jin Air",
    route: "TLS → Jin Air",
    deliveredAt: "2026-12-11T01:13:56.000Z",
    summary: "A321NX (HL8777) · TLS → Jin Air",
  },
  "REG-VT-NZD": {
    key: "REG-VT-NZD",
    msn: "—",
    type: "A320N",
    registrations: "VT-NZD",
    airline: "IndiGo",
    route: "TLS → IndiGo",
    deliveredAt: "2026-12-11T01:13:06.000Z",
    summary: "A320N (VT-NZD) · TLS → IndiGo",
  },
  "REG-VT-JRP": {
    key: "REG-VT-JRP",
    msn: "—",
    type: "A350-1000",
    registrations: "VT-JRP",
    airline: "Air India",
    route: "TLS → Air India",
    deliveredAt: "2026-12-08T19:32:45.000Z",
    summary: "A350-1000 (VT-JRP) · TLS → Air India",
  },
  "REG-N94750": {
    key: "REG-N94750",
    msn: "—",
    type: "A321NX",
    registrations: "N94750",
    airline: "United Airlines",
    route: "XFW → United Airlines",
    deliveredAt: "2026-12-03T12:08:57.000Z",
    summary: "A321NX (N94750) · XFW → United Airlines",
  },
  "REG-N277BZ": {
    key: "REG-N277BZ",
    msn: "—",
    type: "A220-300",
    registrations: "N277BZ",
    airline: "Breeze Airways",
    route: "BFM → Breeze Airways",
    deliveredAt: "2026-12-02T17:03:27.000Z",
    summary: "A220-300 (N277BZ) · BFM → Breeze Airways",
  },
  "REG-CC-DOF": {
    key: "REG-CC-DOF",
    msn: "—",
    type: "A320N",
    registrations: "CC-DOF",
    airline: "JetSMART",
    route: "BFM → JetSMART",
    deliveredAt: "2026-12-01T19:53:37.000Z",
    summary: "A320N (CC-DOF) · BFM → JetSMART",
  },
  "REG-TF-IAI": {
    key: "REG-TF-IAI",
    msn: "—",
    type: "A321NX",
    registrations: "TF-IAI",
    airline: "Icelandair",
    route: "XFW → Icelandair",
    deliveredAt: "2026-12-01T17:58:31.000Z",
    summary: "A321NX (TF-IAI) · XFW → Icelandair",
  },
  "REG-9A-CAY": {
    key: "REG-9A-CAY",
    msn: "—",
    type: "A220-300",
    registrations: "9A-CAY",
    airline: "Croatia Airlines",
    route: "YMX → Croatia Airlines",
    deliveredAt: "2026-12-01T13:58:56.000Z",
    summary: "A220-300 (9A-CAY) · YMX → Croatia Airlines",
  },
  "REG-TC-LHM": {
    key: "REG-TC-LHM",
    msn: "—",
    type: "A350-900",
    registrations: "TC-LHM",
    airline: "Turkish Airlines",
    route: "TLS → Turkish Airlines",
    deliveredAt: "2026-12-01T13:58:06.000Z",
    summary: "A350-900 (TC-LHM) · TLS → Turkish Airlines",
  },
  "REG-B-32UC": {
    key: "REG-B-32UC",
    msn: "—",
    type: "A320N",
    registrations: "B-32UC",
    airline: "China Express Airlines",
    route: "TLS → China Express Airlines",
    deliveredAt: "2026-12-01T13:57:28.000Z",
    summary: "A320N (B-32UC) · TLS → China Express Airlines",
  },
  "REG-B-32UE": {
    key: "REG-B-32UE",
    msn: "—",
    type: "A320N",
    registrations: "B-32UE",
    airline: "West Air",
    route: "TLS → West Air",
    deliveredAt: "2026-12-01T13:56:49.000Z",
    summary: "A320N (B-32UE) · TLS → West Air",
  },
  "REG-A9C-TJ": {
    key: "REG-A9C-TJ",
    msn: "—",
    type: "A320N",
    registrations: "A9C-TJ",
    airline: "Gulf Air",
    route: "TLS → Gulf Air",
    deliveredAt: "2026-12-01T12:16:50.000Z",
    summary: "A320N (A9C-TJ) · TLS → Gulf Air",
  },
  "REG-OE-LUJ": {
    key: "REG-OE-LUJ",
    msn: "—",
    type: "A320N",
    registrations: "OE-LUJ",
    airline: "easyJet",
    route: "TLS → easyJet",
    deliveredAt: "2026-12-01T12:15:56.000Z",
    summary: "A320N (OE-LUJ) · TLS → easyJet",
  },
};

function normAlnum(val) {
  return String(val || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// Exclut les immatriculations d'essais Airbus (F-WWxx / F-WZxx) et callsigns AIB
function isAirbusTestAircraft(registration, callsign = "") {
  const regNorm = normAlnum(registration);
  if (/^F(?:WW|WZ)[A-Z0-9]{2,4}$/.test(regNorm)) return true;
  const csNorm = normAlnum(callsign);
  if (/^AIB\d+/.test(csNorm)) return true;
  return false;
}

// Normalise et valide uniquement : A350, A339, A320neo, A321neo, A321LR, A321XLR
function normalizeTargetDeliveryType(rawType) {
  const compact = String(rawType || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!compact) return null;

  if (/^A350(?:900|1000|9|K)?$|^A35[9K]$/.test(compact)) return "A350";
  if (/^A339$|^A330900(?:NEO)?$|^A339NEO$/.test(compact)) return "A339";
  if (/^A321XLR$|^A21NY?XLR$|^A321NYXLR$/.test(compact)) return "A321XLR";
  if (/^A321LR$|^A21NLR$|^A321NLR$/.test(compact)) return "A321LR";
  if (/^A321NEO$|^A321N$|^A21N$/.test(compact)) return "A321neo";
  if (/^A320NEO$|^A320N$|^A20N$/.test(compact)) return "A320neo";

  return null;
}

// ICAO24 neuf : inconnu de hexdb (404) et donc sans type ni immatriculation
function isUnindexedNewAircraft(o) {
  const rawType = [o?.type, o?.typeCode, o?.model].filter(Boolean).join(" ").trim();
  if (rawType) return false;
  return (o?.v === 2 && o?.indexed === false) || o?.indexedInHexdb === false;
}

function isEligibleDeliveryAircraft(metaOrObj, callsign = "") {
  const reg = metaOrObj?.registration || metaOrObj?.registrations || "";
  if (isAirbusTestAircraft(reg, callsign)) return false;
  if (IGNORED_ICAO24.has(String(metaOrObj?.icao24 || "").toLowerCase())) return false;
  if (isUnindexedNewAircraft(metaOrObj)) return true;

  const rawType = [
    metaOrObj?.type,
    metaOrObj?.typeCode,
    metaOrObj?.model,
  ]
    .filter(Boolean)
    .join(" ");

  return Boolean(normalizeTargetDeliveryType(rawType));
}

function createEmptyStore() {
  return {
    updatedAt: null,
    counter: {},
    decemberDeliveriesByMsn: { ...INITIAL_DEC_DELIVERIES },
    incomingFerryFlights: {},
    firstFlightCandidates: {},
    pendingFirstFlightChecks: {},
    aircraftHistoryCache: {},
    quota: {
      day: new Date().toISOString().slice(0, 10),
      usedToday: 0,
      remainingReported: null,
      dailyLimit: DAILY_REQUEST_LIMIT,
      safeCap: DAILY_SAFE_CAP,
    },
    icaoMetaCache: {},
    latestActiveSnapshots: [],
    stats: {
      lastHistoryChecks: 0,
      lastCandidatesAdded: 0,
      lastDeparturesSeen: 0,
      pendingChecksRemaining: 0,
      incomingFerryCount: 0,
    },
  };
}

function loadStore() {
  if (!fs.existsSync(OUTPUT_FILE)) {
    return createEmptyStore();
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf8"));
    if (!parsed.icaoMetaCache) parsed.icaoMetaCache = {};
    if (!parsed.decemberDeliveriesByMsn) parsed.decemberDeliveriesByMsn = {};
    if (!parsed.incomingFerryFlights) parsed.incomingFerryFlights = {};
    if (!parsed.firstFlightCandidates) parsed.firstFlightCandidates = {};
    if (!parsed.pendingFirstFlightChecks) parsed.pendingFirstFlightChecks = {};
    if (!parsed.aircraftHistoryCache) parsed.aircraftHistoryCache = {};
    if (!Array.isArray(parsed.latestActiveSnapshots)) parsed.latestActiveSnapshots = [];
    if (!parsed.counter) parsed.counter = {};
    if (!parsed.stats) parsed.stats = {};

    for (const [key, item] of Object.entries(INITIAL_DEC_DELIVERIES)) {
      const existing = parsed.decemberDeliveriesByMsn[key];
      if (!existing) {
        parsed.decemberDeliveriesByMsn[key] = { ...item };
      } else {
        const keptMsn = existing.msn && existing.msn !== "—" ? existing.msn : item.msn;
        const cleaned = { ...existing, ...item, msn: keptMsn };
        delete cleaned.postUrl;
        parsed.decemberDeliveriesByMsn[key] = cleaned;
      }
    }

    for (const item of Object.values(parsed.decemberDeliveriesByMsn)) {
      if (item?.postUrl && /https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i.test(item.postUrl)) {
        delete item.postUrl;
      }
    }

    return parsed;
  } catch (err) {
    console.warn("Fichier JSON existant illisible, réinitialisation :", err.message);
    return createEmptyStore();
  }
}

function isAlreadyConfirmed(store, registration, icao24 = "") {
  const regNorm = normAlnum(registration);
  const hexNorm = String(icao24 || "").trim().toLowerCase();
  return Object.values(store.decemberDeliveriesByMsn || {}).some((d) => {
    if (hexNorm && String(d.icao24 || "").trim().toLowerCase() === hexNorm) return true;
    if (!regNorm) return false;
    const regs = String(d.registrations || "").split("→").map(normAlnum);
    return regs.includes(regNorm);
  });
}

function parseDeliveryPost(text, createdAt, uri, actor) {
  const raw = String(text || "");
  const isDelivery = /(?:^|\s|#|\[)(?:delivery|delivered)(?:\s*flight|\s*:|\s*\]|\b)/i.test(raw);
  const isTestOnly = /\b(first\s*flight|test\s*flight|customer\s*acceptance|caf\b|taxi\s*check|rto\b)\b/i.test(raw);
  if (!isDelivery || isTestOnly) return null;

  const msnMatch = raw.match(/\bMSN\s*[:#-]?\s*(\d{3,5})\b/i);
  const typeMatch = raw.match(/\b(A319(?:-\d{3}|neo)?|A320(?:-\d{3}|neo)?|A321(?:-\d{3}|neo|XLR|LR)?|A330(?:-\d{3}|neo)?|A350(?:-\d{3}|F|ULR)?|A220(?:-\d{3})?|BCS[13])\b/i);
  const routeMatch = raw.match(/\b([A-Z]{3})\s*(?:->|→|–|-|to)\s*([A-Z]{3})\b/);
  const regs = raw.match(/\b(?:[A-Z]{1,2}-[A-Z0-9]{2,5}|N\d{1,5}[A-Z]{0,2}|JA\d{2,4}[A-Z]{0,2}|B-\d{4}[A-Z0-9]?|HL\d{4})\b/g) || [];

  const msn = msnMatch ? msnMatch[1] : "";
  const finalReg = regs.length ? regs[regs.length - 1].toUpperCase() : "";
  const uniqueKey = msn ? `MSN-${msn}` : (finalReg ? `REG-${finalReg}` : "");
  if (!uniqueKey) return null;

  const rkey = String(uri || "").split("/").pop();
  const postUrl = rkey ? `https://bsky.app/profile/${actor}/post/${rkey}` : "";
  const cleanSummary = raw
    .replace(/https?:\/\/\S+/g, "")
    .replace(/#[A-Za-z0-9_]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    key: uniqueKey,
    msn: msn || "—",
    type: typeMatch ? typeMatch[1].toUpperCase() : "Airbus",
    registrations: [...new Set(regs.map((r) => r.toUpperCase()))].join(" → ") || "—",
    route: routeMatch ? `${routeMatch[1]} → ${routeMatch[2]}` : "—",
    deliveredAt: createdAt,
    summary: cleanSummary,
    postUrl,
  };
}

async function syncFromBskyActor(actor, store) {
  let cursor = null;
  let pages = 0;
  let reachedBeforeDec = false;
  let scannedPosts = 0;

  while (pages < 35 && !reachedBeforeDec) {
    const url = new URL(BSKY_FEED_URL);
    url.searchParams.set("actor", actor);
    url.searchParams.set("filter", "posts_no_replies");
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);

    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { ok: false, scannedPosts };

    const data = await res.json();
    const feed = Array.isArray(data.feed) ? data.feed : [];
    if (feed.length === 0) break;

    for (const item of feed) {
      if (item.reason) continue;
      const record = item.post?.record;
      const createdAt = record?.createdAt || "";
      if (!createdAt) continue;
      scannedPosts += 1;
      if (createdAt < DEC_START_ISO) {
        reachedBeforeDec = true;
        break;
      }

      const parsed = parseDeliveryPost(record.text, createdAt, item.post?.uri, actor);
      if (parsed) {
        const finalReg = parsed.registrations !== "—"
          ? normAlnum(parsed.registrations.split(" → ").pop())
          : "";
        const existing = Object.values(store.decemberDeliveriesByMsn).find(
          (e) =>
            e.key === parsed.key ||
            (finalReg && String(e.registrations || "").split("→").map(normAlnum).includes(finalReg))
        );
        if (!existing) {
          store.decemberDeliveriesByMsn[parsed.key] = parsed;
        } else if (existing.msn === "—" && parsed.msn !== "—") {
          existing.msn = parsed.msn;
        }
      }
    }

    cursor = data.cursor || null;
    if (!cursor) break;
    pages += 1;
    await new Promise((r) => setTimeout(r, 150));
  }

  return { ok: true, scannedPosts };
}

async function syncDecemberDeliveries(store) {
  for (const actor of ["aviation.flights", "aviation-flights.bsky.social"]) {
    try {
      const result = await syncFromBskyActor(actor, store);
      if (result.ok && result.scannedPosts > 0) {
        console.log(`Sync Bluesky ${actor} : ${result.scannedPosts} posts lus.`);
        return;
      }
    } catch (err) {
      console.warn(`Erreur sync ${actor} :`, err.message);
    }
  }
}

function computeCounter(store, nowIso) {
  const decemberDelivered = Object.keys(store.decemberDeliveriesByMsn || {}).length;
  const ytdDelivered = BASELINE_BEFORE_DEC + decemberDelivered;
  const decemberTarget = ANNUAL_TARGET - BASELINE_BEFORE_DEC;
  const remainingToTarget = Math.max(0, ANNUAL_TARGET - ytdDelivered);

  const now = new Date(nowIso);
  const isDec2026 = now.getUTCFullYear() === 2026 && now.getUTCMonth() === 11;
  const dayOfMonth = isDec2026 ? now.getUTCDate() : 31;
  const remainingDaysInDec = isDec2026 ? Math.max(1, 31 - dayOfMonth + 1) : 1;

  const unconfirmedFirstFlights = Object.values(store.firstFlightCandidates || {}).filter(
    (c) => !isAlreadyConfirmed(store, c.registration, c.icao24)
  ).length;

  const incomingFerryFlights = Object.keys(store.incomingFerryFlights || {}).length;

  store.counter = {
    baselineBeforeDec: BASELINE_BEFORE_DEC,
    annualTarget: ANNUAL_TARGET,
    decemberTarget,
    decemberDelivered,
    unconfirmedFirstFlights,
    incomingFerryFlights,
    ytdDelivered,
    remainingToTarget,
    annualProgressPct: Number(((ytdDelivered / ANNUAL_TARGET) * 100).toFixed(1)),
    decProgressPct: Number(((decemberDelivered / decemberTarget) * 100).toFixed(1)),
    dayOfMonth,
    remainingDaysInDec,
    actualDailyPace: Number((decemberDelivered / Math.max(1, dayOfMonth)).toFixed(2)),
    requiredDailyPace: Number((remainingToTarget / remainingDaysInDec).toFixed(2)),
  };
}

function pickDiagnosticHeaders(res) {
  const keys = [
    "content-type",
    "x-rate-limit-remaining",
    "x-rate-limit-retry-after-seconds",
    "www-authenticate",
  ];
  const out = {};
  for (const k of keys) {
    const v = res.headers.get(k);
    if (v !== null) out[k] = v;
  }
  return out;
}

class TokenManager {
  constructor() {
    this.clientId = (process.env.OPENSKY_CLIENT_ID || "").trim();
    this.clientSecret = (process.env.OPENSKY_CLIENT_SECRET || "").trim();
    this.token = null;
    this.fetchedAt = 0;
    this.tokenError = null;
  }

  get hasClientId() {
    return Boolean(this.clientId);
  }

  get hasClientSecret() {
    return Boolean(this.clientSecret);
  }

  async getToken() {
    if (!this.clientId || !this.clientSecret) {
      this.tokenError = "OPENSKY_CLIENT_ID ou OPENSKY_CLIENT_SECRET absent/vide.";
      return null;
    }

    if (this.token && Date.now() - this.fetchedAt < 25 * 60 * 1000) {
      return this.token;
    }

    try {
      const body = new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.clientId,
        client_secret: this.clientSecret,
      });
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        this.tokenError = `OAuth HTTP ${res.status}: ${(await res.text()).slice(0, 250)}`;
        this.token = null;
        return null;
      }
      const data = await res.json();
      if (!data.access_token) {
        this.tokenError = "Réponse OAuth sans access_token.";
        this.token = null;
        return null;
      }
      this.token = data.access_token;
      this.fetchedAt = Date.now();
      this.tokenError = null;
      return this.token;
    } catch (err) {
      this.tokenError = `Exception OAuth: ${err.message}`;
      this.token = null;
      return null;
    }
  }

  invalidate() {
    this.token = null;
    this.fetchedAt = 0;
  }
}

async function openskyGet(url, tokenMgr) {
  let lastRes = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await tokenMgr.getToken();
    const headers = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(20000),
    });
    lastRes = res;

    if (res.status === 401 && attempt === 0 && token) {
      tokenMgr.invalidate();
      continue;
    }
    return res;
  }
  return lastRes;
}

function canSpendCredits(store) {
  if (store.quota.usedToday >= DAILY_SAFE_CAP) {
    return { ok: false, reason: `DAILY_SAFE_CAP atteint (${store.quota.usedToday}/${DAILY_SAFE_CAP})` };
  }
  if (
    typeof store.quota.remainingReported === "number" &&
    store.quota.remainingReported <= MIN_REMAINING_CREDITS
  ) {
    return {
      ok: false,
      reason: `Plancher de crédits atteint (${store.quota.remainingReported} <= ${MIN_REMAINING_CREDITS})`,
    };
  }
  return { ok: true, reason: null };
}

function recordQuotaHeaders(res, store) {
  const rem = res.headers.get("x-rate-limit-remaining");
  if (rem === null || rem.trim() === "") {
    store.quota.usedToday += 1;
    return;
  }
  const num = Number(rem);
  if (!Number.isFinite(num)) {
    store.quota.usedToday += 1;
    return;
  }

  if (typeof store.quota.remainingReported === "number" && num <= store.quota.remainingReported) {
    store.quota.usedToday += Math.max(1, store.quota.remainingReported - num);
  } else if (store.quota.remainingReported === null && num <= DAILY_REQUEST_LIMIT) {
    store.quota.usedToday = Math.max(store.quota.usedToday, DAILY_REQUEST_LIMIT - num);
  } else {
    store.quota.usedToday += 1;
  }
  store.quota.remainingReported = num;
}

async function getAircraftMeta(icao24, cache) {
  const cur = cache[icao24];
  const stale = cur && !cur.indexed && cur.checkedAt && Date.now() - Date.parse(cur.checkedAt) > 6 * 3600 * 1000;
  if (cur && cur.v === 2 && !stale) {
    return cur;
  }
  try {
    const res = await fetch(`${HEXDB_URL}/${icao24}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const fallback = {
        v: 2,
        checkedAt: new Date().toISOString(),
        indexed: false,
        manufacturer: "",
        owner: "",
        registration: "",
        type: "",
        typeCode: "",
        msn: "",
      };
      cache[icao24] = fallback;
      return fallback;
    }
    const data = await res.json();
    const meta = {
      v: 2,
      checkedAt: new Date().toISOString(),
      indexed: true,
      manufacturer: String(data.Manufacturer || "").trim(),
      owner: String(data.RegisteredOwners || "").trim(),
      registration: String(data.Registration || "").trim().toUpperCase(),
      type: String(data.Type || "").trim().toUpperCase(),
      typeCode: String(data.ICAOTypeCode || "").trim().toUpperCase(),
      msn: String(data.SerialNumber || "").trim(),
    };
    cache[icao24] = meta;
    return meta;
  } catch {
    return {
      v: 1,
      checkedAt: null,
      indexed: false,
      manufacturer: "",
      owner: "",
      registration: "",
      type: "",
      typeCode: "",
      msn: "",
    };
  }
}

async function hasAnyRecordedFlight(icao24, nowUnix, store, tokenMgr, historyHttpStatusCounts, historyErrorsSample) {
  const cached = store.aircraftHistoryCache[icao24];
  if (cached?.s === "r") return { hasFlight: true, checkedNow: false };
  if (cached?.s === "f") return { hasFlight: false, checkedNow: false };

  const creditGate = canSpendCredits(store);
  if (!creditGate.ok) {
    return { hasFlight: null, checkedNow: false, stopReason: creditGate.reason };
  }

  const end = nowUnix;
  const begin = Math.max(0, end - HISTORY_LOOKBACK_SEC);
  const url = `${AIRCRAFT_FLIGHTS_URL}?icao24=${icao24}&begin=${begin}&end=${end}`;

  let res;
  try {
    res = await openskyGet(url, tokenMgr);
  } catch (err) {
    historyHttpStatusCounts.NETWORK_ERROR = (historyHttpStatusCounts.NETWORK_ERROR || 0) + 1;
    if (historyErrorsSample.length < 5) {
      historyErrorsSample.push({ icao24, status: "NETWORK_ERROR", url, body: err.message });
    }
    return { hasFlight: null, checkedNow: true };
  }

  const statusKey = String(res.status);
  historyHttpStatusCounts[statusKey] = (historyHttpStatusCounts[statusKey] || 0) + 1;
  recordQuotaHeaders(res, store);

  if (res.status === 429 || res.status === 401 || res.status === 403) {
    const body = (await res.text()).slice(0, 250);
    if (historyErrorsSample.length < 5) {
      historyErrorsSample.push({
        icao24,
        status: res.status,
        url,
        headers: pickDiagnosticHeaders(res),
        body,
      });
    }
    return { hasFlight: null, checkedNow: true, stopReason: `HTTP ${res.status} sur /api/flights/aircraft (${icao24})` };
  }

  if (res.status === 404) {
    return { hasFlight: false, checkedNow: true };
  }

  if (!res.ok) {
    return { hasFlight: null, checkedNow: true };
  }

  const rawText = await res.text();
  try {
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) return { hasFlight: null, checkedNow: true };
    return { hasFlight: parsed.length > 0, checkedNow: true };
  } catch {
    return { hasFlight: null, checkedNow: true };
  }
}

function upsertCandidate(store, payload) {
  const existing = store.firstFlightCandidates[payload.icao24];
  if (!existing) {
    store.firstFlightCandidates[payload.icao24] = payload;
    return true;
  }

  if (payload.firstSeenUnix && (!existing.firstSeenUnix || payload.firstSeenUnix < existing.firstSeenUnix)) {
    existing.zone = payload.zone;
    existing.departureAirport = payload.departureAirport;
    existing.arrivalAirport = payload.arrivalAirport;
    existing.isLocalFlight = payload.isLocalFlight;
    existing.callsign = payload.callsign;
    existing.firstSeenUnix = payload.firstSeenUnix;
    existing.departedAt = new Date(payload.firstSeenUnix * 1000).toISOString();
    existing.source = payload.source;
  } else {
    if (!existing.arrivalAirport && payload.arrivalAirport) existing.arrivalAirport = payload.arrivalAirport;
    if (!existing.callsign && payload.callsign) existing.callsign = payload.callsign;
    if (payload.source === "departure_api") existing.source = "departure_api";
  }

  if (!existing.registration && payload.registration) existing.registration = payload.registration;
  if (!existing.owner && payload.owner) existing.owner = payload.owner;
  if (!existing.type && payload.type) existing.type = payload.type;
  if (!existing.msn && payload.msn) existing.msn = payload.msn;
  if (payload.indexedInHexdb) existing.indexedInHexdb = true;
  return false;
}

function upsertPending(store, cand) {
  const existing = store.pendingFirstFlightChecks[cand.icao24];
  if (!existing || cand.firstSeenUnix < existing.firstSeenUnix) {
    store.pendingFirstFlightChecks[cand.icao24] = cand;
    return !existing;
  }
  if (!existing.arrivalAirport && cand.arrivalAirport) {
    existing.arrivalAirport = cand.arrivalAirport;
    existing.isLocalFlight = cand.isLocalFlight;
  }
  if (!existing.callsign && cand.callsign) existing.callsign = cand.callsign;
  return false;
}

async function main() {
  const store = loadStore();
  const nowIso = new Date().toISOString();
  const nowUnix = Math.floor(Date.now() / 1000);
  const today = nowIso.slice(0, 10);
  const newDeliveryStartUnix = Math.floor(Date.parse(NEW_DELIVERY_START_ISO) / 1000);

  if (!store.quota || store.quota.day !== today) {
    store.quota = {
      day: today,
      usedToday: 0,
      remainingReported: null,
      dailyLimit: DAILY_REQUEST_LIMIT,
      safeCap: DAILY_SAFE_CAP,
    };
  }

  if (ENABLE_BSKY_SYNC) {
    await syncDecemberDeliveries(store);
  }

  const tokenMgr = new TokenManager();
  const initialToken = await tokenMgr.getToken();

  let stoppedReason = initialToken
    ? null
    : (tokenMgr.tokenError || "Impossible d'obtenir un token OAuth OpenSky.");

  let departuresSeen = 0;
  let newPendingQueued = 0;
  let historyChecksUsed = 0;
  let historyFilteredOut = 0;
  let historyCheckFailed = 0;
  let candidatesAdded = 0;
  const activeSnapshots = [];
  const nextIncomingFerry = {};

  const departureHttpStatusCounts = {};
  const departureErrorsSample = [];
  const historyHttpStatusCounts = {};
  const historyErrorsSample = [];
  const liveHttpStatusCounts = {};
  const liveErrorsSample = [];

  // 2. Récupère les départs sur les 5 sites Airbus
  const beginDepUnix = Math.max(newDeliveryStartUnix, nowUnix - DEPARTURE_LOOKBACK_SEC);

  for (const site of AIRBUS_SITES) {
    if (stoppedReason) break;
    const creditGate = canSpendCredits(store);
    if (!creditGate.ok) {
      stoppedReason = creditGate.reason;
      break;
    }

    const url = `${DEPARTURES_URL}?airport=${site.icao}&begin=${beginDepUnix}&end=${nowUnix}`;
    let res;
    try {
      res = await openskyGet(url, tokenMgr);
    } catch (err) {
      departureHttpStatusCounts.NETWORK_ERROR = (departureHttpStatusCounts.NETWORK_ERROR || 0) + 1;
      if (departureErrorsSample.length < 5) {
        departureErrorsSample.push({ site: site.code, status: "NETWORK_ERROR", body: err.message });
      }
      continue;
    }

    const statusKey = String(res.status);
    departureHttpStatusCounts[statusKey] = (departureHttpStatusCounts[statusKey] || 0) + 1;
    recordQuotaHeaders(res, store);

    if (res.status === 429 || res.status === 401 || res.status === 403) {
      const body = (await res.text()).slice(0, 250);
      stoppedReason = `HTTP ${res.status} sur /api/flights/departure (${site.code})`;
      if (departureErrorsSample.length < 5) {
        departureErrorsSample.push({
          site: site.code,
          status: res.status,
          headers: pickDiagnosticHeaders(res),
          body,
        });
      }
      break;
    }

    if (res.status === 404) {
      await new Promise((r) => setTimeout(r, 200));
      continue;
    }

    if (!res.ok) {
      const body = (await res.text()).slice(0, 250);
      if (departureErrorsSample.length < 5) {
        departureErrorsSample.push({
          site: site.code,
          status: res.status,
          headers: pickDiagnosticHeaders(res),
          body,
        });
      }
      continue;
    }

    const rawText = await res.text();
    let flights;
    try {
      flights = JSON.parse(rawText);
    } catch {
      if (departureErrorsSample.length < 5) {
        departureErrorsSample.push({ site: site.code, status: "INVALID_JSON", body: rawText.slice(0, 250) });
      }
      continue;
    }

    if (!Array.isArray(flights)) continue;
    departuresSeen += flights.length;

    for (const f of flights) {
      const icao24 = String(f.icao24 || "").trim().toLowerCase();
      const firstSeenUnix = Number(f.firstSeen);
      if (!icao24 || !Number.isFinite(firstSeenUnix) || firstSeenUnix <= 0) continue;
      if (firstSeenUnix < newDeliveryStartUnix) continue;

      const callsign = String(f.callsign || "").trim().toUpperCase();
      const arrivalAirport = String(f.estArrivalAirport || "").trim().toUpperCase();
      const cand = {
        icao24,
        zone: site.code,
        departureAirport: site.icao,
        arrivalAirport,
        isLocalFlight: Boolean(arrivalAirport && arrivalAirport === site.icao),
        callsign,
        firstSeenUnix,
        departedAt: new Date(firstSeenUnix * 1000).toISOString(),
        source: "departure_api",
      };

      const cached = store.aircraftHistoryCache[icao24];
      if (cached?.s === "r") continue;

      if (cached?.s === "f") {
        const meta = { ...(await getAircraftMeta(icao24, store.icaoMetaCache)), icao24 };
        if (!isEligibleDeliveryAircraft(meta, callsign)) {
          delete store.pendingFirstFlightChecks[icao24];
          continue;
        }
        const normType = normalizeTargetDeliveryType(`${meta.type || ""} ${meta.typeCode || ""}`) || meta.type || meta.typeCode || "";
        const added = upsertCandidate(store, {
          ...cand,
          registration: meta.registration || "",
          type: normType,
          owner: meta.owner || "",
          msn: meta.msn || "",
          indexedInHexdb: Boolean(meta.indexed),
          priorLookbackDays: HISTORY_LOOKBACK_DAYS,
          detectedAt: nowIso,
        });
        if (added) candidatesAdded += 1;
        delete store.pendingFirstFlightChecks[icao24];
        continue;
      }

      if (upsertPending(store, cand)) newPendingQueued += 1;
    }

    await new Promise((r) => setTimeout(r, 200));
  }

  // 3. Vérification historique des départs détectés
  const pendingList = Object.values(store.pendingFirstFlightChecks)
    .sort((a, b) => a.firstSeenUnix - b.firstSeenUnix);

  for (const cand of pendingList) {
    if (stoppedReason) break;
    if (historyChecksUsed >= MAX_HISTORY_CHECKS_PER_RUN) break;

    const creditGate = canSpendCredits(store);
    if (!creditGate.ok) {
      stoppedReason = creditGate.reason;
      break;
    }

    if (store.aircraftHistoryCache[cand.icao24]) {
      delete store.pendingFirstFlightChecks[cand.icao24];
      continue;
    }

    const end = Math.floor(cand.firstSeenUnix) - 60;
    const begin = Math.max(0, end - HISTORY_LOOKBACK_SEC);
    const url = `${AIRCRAFT_FLIGHTS_URL}?icao24=${cand.icao24}&begin=${begin}&end=${end}`;
    historyChecksUsed += 1;

    let res;
    try {
      res = await openskyGet(url, tokenMgr);
    } catch (err) {
      historyCheckFailed += 1;
      historyHttpStatusCounts.NETWORK_ERROR = (historyHttpStatusCounts.NETWORK_ERROR || 0) + 1;
      if (historyErrorsSample.length < 5) {
        historyErrorsSample.push({ icao24: cand.icao24, status: "NETWORK_ERROR", url, body: err.message });
      }
      continue;
    }

    const statusKey = String(res.status);
    historyHttpStatusCounts[statusKey] = (historyHttpStatusCounts[statusKey] || 0) + 1;
    recordQuotaHeaders(res, store);

    if (res.status === 429 || res.status === 401 || res.status === 403) {
      const body = (await res.text()).slice(0, 250);
      stoppedReason = `HTTP ${res.status} sur /api/flights/aircraft (${cand.icao24})`;
      if (historyErrorsSample.length < 5) {
        historyErrorsSample.push({
          icao24: cand.icao24,
          status: res.status,
          url,
          headers: pickDiagnosticHeaders(res),
          body,
        });
      }
      break;
    }

    let priorFlights = null;
    if (res.status === 404) {
      priorFlights = [];
    } else if (res.ok) {
      const rawText = await res.text();
      try {
        const parsed = JSON.parse(rawText);
        if (!Array.isArray(parsed)) {
          historyCheckFailed += 1;
          if (historyErrorsSample.length < 5) {
            historyErrorsSample.push({ icao24: cand.icao24, status: "NON_ARRAY", url, body: rawText.slice(0, 250) });
          }
          continue;
        }
        priorFlights = parsed.filter((pf) => {
          const pfFirst = Number(pf?.firstSeen);
          const pfLast = Number(pf?.lastSeen);
          if (Number.isFinite(pfFirst) && pfFirst > 0) return pfFirst < cand.firstSeenUnix - 120;
          if (Number.isFinite(pfLast) && pfLast > 0) return pfLast < cand.firstSeenUnix - 60;
          return true;
        });
      } catch {
        historyCheckFailed += 1;
        if (historyErrorsSample.length < 5) {
          historyErrorsSample.push({ icao24: cand.icao24, status: "INVALID_JSON", url, body: rawText.slice(0, 250) });
        }
        continue;
      }
    } else {
      historyCheckFailed += 1;
      const body = (await res.text()).slice(0, 250);
      if (historyErrorsSample.length < 5) {
        historyErrorsSample.push({
          icao24: cand.icao24,
          status: res.status,
          url,
          headers: pickDiagnosticHeaders(res),
          body,
        });
      }
      continue;
    }

    if (priorFlights.length > 0) {
      store.aircraftHistoryCache[cand.icao24] = { s: "r", n: priorFlights.length, t: nowIso };
      delete store.pendingFirstFlightChecks[cand.icao24];
      historyFilteredOut += 1;
    } else {
      const meta = await getAircraftMeta(cand.icao24, store.icaoMetaCache);
      store.aircraftHistoryCache[cand.icao24] = { s: "f", n: 0, t: nowIso };
      delete store.pendingFirstFlightChecks[cand.icao24];

      if (isEligibleDeliveryAircraft({ ...meta, icao24: cand.icao24 }, cand.callsign)) {
        const normType = normalizeTargetDeliveryType(`${meta.type || ""} ${meta.typeCode || ""}`) || meta.type || meta.typeCode || "";
        const added = upsertCandidate(store, {
          ...cand,
          registration: meta.registration || "",
          type: normType,
          owner: meta.owner || "",
          msn: meta.msn || "",
          indexedInHexdb: Boolean(meta.indexed),
          priorLookbackDays: HISTORY_LOOKBACK_DAYS,
          detectedAt: nowIso,
        });
        if (added) candidatesAdded += 1;
      }
    }

    await new Promise((r) => setTimeout(r, 150));
  }

  // 4. Radar live sur les 5 sites + détection automatique "Fery Flight Incoming" si 0 vol enregistré
  if (ENABLE_LIVE_RADAR && !stoppedReason) {
    for (const site of AIRBUS_SITES) {
      if (stoppedReason) break;
      const creditGate = canSpendCredits(store);
      if (!creditGate.ok) {
        stoppedReason = creditGate.reason;
        break;
      }

      const url = `${STATES_URL}?lamin=${site.lamin}&lomin=${site.lomin}&lamax=${site.lamax}&lomax=${site.lomax}&extended=1`;
      let res;
      try {
        res = await openskyGet(url, tokenMgr);
      } catch (err) {
        liveHttpStatusCounts.NETWORK_ERROR = (liveHttpStatusCounts.NETWORK_ERROR || 0) + 1;
        if (liveErrorsSample.length < 5) {
          liveErrorsSample.push({ site: site.code, status: "NETWORK_ERROR", body: err.message });
        }
        continue;
      }

      const statusKey = String(res.status);
      liveHttpStatusCounts[statusKey] = (liveHttpStatusCounts[statusKey] || 0) + 1;
      recordQuotaHeaders(res, store);

      if (res.status === 429 || res.status === 401 || res.status === 403) {
        const body = (await res.text()).slice(0, 250);
        stoppedReason = `HTTP ${res.status} sur /api/states/all (${site.code})`;
        if (liveErrorsSample.length < 5) {
          liveErrorsSample.push({
            site: site.code,
            status: res.status,
            headers: pickDiagnosticHeaders(res),
            body,
          });
        }
        break;
      }

      if (!res.ok) continue;
      const data = await res.json();
      const states = Array.isArray(data.states) ? data.states : [];

      for (const s of states) {
        const icao24 = String(s[0] || "").trim().toLowerCase();
        if (!icao24) continue;

        const category = Number(s[17]);
        if (Number.isFinite(category) && category >= 14) continue; // drone, véhicule, obstacle
        const callsign = String(s[1] || "").trim().toUpperCase();
        const lon = s[5];
        const lat = s[6];
        const baroAltitude = s[7];
        const onGround = Boolean(s[8]);
        const verticalRate = s[11];
        const geoAltitude = s[13];
        const altMeters = typeof geoAltitude === "number" ? geoAltitude : baroAltitude;
        const meta = await getAircraftMeta(icao24, store.icaoMetaCache);

        const eligibleDelivery = isEligibleDeliveryAircraft({ ...meta, icao24 }, callsign);
        const normType = normalizeTargetDeliveryType(`${meta.type || ""} ${meta.typeCode || ""}`) || meta.type || meta.typeCode || "";

        let cachedHistory = store.aircraftHistoryCache[icao24];
        let neverFlown = cachedHistory?.s === "f";

        if (eligibleDelivery && !cachedHistory && !store.firstFlightCandidates[icao24] && historyChecksUsed < MAX_HISTORY_CHECKS_PER_RUN) {
          const check = await hasAnyRecordedFlight(
            icao24,
            nowUnix,
            store,
            tokenMgr,
            historyHttpStatusCounts,
            historyErrorsSample
          );
          if (check.checkedNow) historyChecksUsed += 1;
          if (check.stopReason) stoppedReason = check.stopReason;
          if (check.hasFlight === true) {
            store.aircraftHistoryCache[icao24] = { s: "r", n: 1, t: nowIso };
            cachedHistory = store.aircraftHistoryCache[icao24];
          } else if (check.hasFlight === false) {
            store.aircraftHistoryCache[icao24] = { s: "f", n: 0, t: nowIso };
            cachedHistory = store.aircraftHistoryCache[icao24];
            neverFlown = true;
          }
        }

        const isFerryIncoming =
          eligibleDelivery &&
          neverFlown &&
          !store.firstFlightCandidates[icao24] &&
          !isAlreadyConfirmed(store, meta.registration, icao24);

        if (isFerryIncoming) {
          nextIncomingFerry[icao24] = {
            icao24,
            zone: site.code,
            site: site.code,
            registration: meta.registration || "",
            type: normType,
            owner: meta.owner || "",
            callsign,
            onGround,
            neverFlown: true,
            status: STATUS_FERRY_INCOMING,
            updatedAt: nowIso,
          };
        }

        // ICAO24 neuf jamais vu en vol, détecté sur un site Airbus : visible avant le décollage
        if (isFerryIncoming && !meta.indexed && meta.v === 2) {
          const added = upsertCandidate(store, {
            icao24,
            zone: site.code,
            departureAirport: site.icao,
            arrivalAirport: "",
            callsign,
            registration: "",
            type: "",
            owner: "",
            msn: "",
            indexedInHexdb: false,
            onGroundPreFlight: true,
            source: "radar_ground",
            priorLookbackDays: HISTORY_LOOKBACK_DAYS,
            detectedAt: nowIso,
          });
          if (added) candidatesAdded += 1;
        }

        const statusLabel = isFerryIncoming
          ? STATUS_FERRY_INCOMING
          : (eligibleDelivery && cachedHistory?.s === "f"
              ? "first_flight"
              : (cachedHistory?.s === "r" ? "regular" : "pending"));
        if (statusLabel === "regular") continue;

        activeSnapshots.push({
          zone: site.code,
          icao24,
          registration: meta.registration || "",
          type: normType,
          owner: meta.owner || "",
          indexedInHexdb: Boolean(meta.indexed),
          callsign,
          lat,
          lon,
          onGround,
          altitude: typeof altMeters === "number" ? Math.round(altMeters) : null,
          verticalRate: typeof verticalRate === "number" ? Number(verticalRate.toFixed(1)) : null,
          status: statusLabel,
          seenAt: nowIso,
        });

        if (stoppedReason) break;
      }

      await new Promise((r) => setTimeout(r, 200));
    }
  }

  // Un candidat non indexé peut le devenir : on récupère immat./type/propriétaire
  for (const cand of Object.values(store.firstFlightCandidates || {})) {
    if (cand.indexedInHexdb !== false) continue;
    const meta = await getAircraftMeta(cand.icao24, store.icaoMetaCache);
    if (meta.indexed) {
      cand.registration = meta.registration || cand.registration;
      cand.type = normalizeTargetDeliveryType(`${meta.type || ""} ${meta.typeCode || ""}`) || meta.type || meta.typeCode || cand.type;
      cand.owner = meta.owner || cand.owner;
      cand.msn = meta.msn || cand.msn;
      cand.indexedInHexdb = true;
    }
  }

  // Watchlist des 1ers vols planifiés (planned-flights.json)
  const plannedOut = [];
  if (fs.existsSync(PLANNED_FILE)) {
    try {
      const planned = JSON.parse(fs.readFileSync(PLANNED_FILE, "utf8"));
      for (const p of Array.isArray(planned) ? planned : []) {
        const reg = normAlnum(p.registration);
        const hex = String(p.icao24 || "").trim().toLowerCase();
        if (!reg && !hex) continue;
        if (isAlreadyConfirmed(store, p.registration, hex)) continue;
        const cand = Object.values(store.firstFlightCandidates).find(
          (c) => (hex && c.icao24 === hex) || (reg && normAlnum(c.registration) === reg)
        );
        if (cand) {
          if (!cand.registration && p.registration) cand.registration = String(p.registration).toUpperCase();
          if (!cand.type && p.type) cand.type = normalizeTargetDeliveryType(p.type) || cand.type;
          if (!cand.owner && p.owner) cand.owner = p.owner;
        }
        plannedOut.push({
          registration: String(p.registration || "").toUpperCase(),
          icao24: hex || cand?.icao24 || "",
          site: p.site || "",
          type: p.type || "",
          owner: p.owner || "",
          plannedAt: p.plannedAt || "",
          note: p.note || "",
          status: cand ? (cand.departedAt ? "first_flight" : "on_ground") : "planned",
        });
      }
    } catch (err) {
      console.warn(`${PLANNED_FILE} illisible :`, err.message);
    }
  }
  store.plannedFlights = plannedOut;

  // Nettoie tout candidat ou "Fery Flight Incoming" qui ne correspond pas aux types/immatriculations cibles
  for (const [icao24, cand] of Object.entries(store.firstFlightCandidates || {})) {
    if (!isEligibleDeliveryAircraft(cand, cand?.callsign || "")) {
      delete store.firstFlightCandidates[icao24];
    }
  }

  for (const [icao24, prev] of Object.entries(store.incomingFerryFlights || {})) {
    if (nextIncomingFerry[icao24]) continue;
    if (store.aircraftHistoryCache[icao24]?.s === "r") continue;
    if (store.firstFlightCandidates[icao24]) continue;
    if (isAlreadyConfirmed(store, prev?.registration, icao24)) continue;
    if (!isEligibleDeliveryAircraft(prev, prev?.callsign || "")) continue;
    nextIncomingFerry[icao24] = prev;
  }
  store.incomingFerryFlights = nextIncomingFerry;

  for (const cand of Object.values(store.firstFlightCandidates)) {
    cand.confirmedInFeed = isAlreadyConfirmed(store, cand.registration, cand.icao24);
  }

  computeCounter(store, nowIso);
  store.updatedAt = nowIso;
  store.latestActiveSnapshots = activeSnapshots;
  store.stats = {
    lastDeparturesSeen: departuresSeen,
    newPendingQueued,
    pendingChecksRemaining: Object.keys(store.pendingFirstFlightChecks).length,
    incomingFerryCount: Object.keys(store.incomingFerryFlights).length,
    lastHistoryChecks: historyChecksUsed,
    lastHistoryFilteredOut: historyFilteredOut,
    lastHistoryCheckFailed: historyCheckFailed,
    lastCandidatesAdded: candidatesAdded,
    totalFirstFlightCandidates: Object.keys(store.firstFlightCandidates).length,
    cachedRegularAirliners: Object.values(store.aircraftHistoryCache).filter((x) => x.s === "r").length,
    diagnostic: {
      hasClientId: tokenMgr.hasClientId,
      hasClientSecret: tokenMgr.hasClientSecret,
      hasOAuthToken: Boolean(initialToken),
      tokenError: tokenMgr.tokenError,
      stoppedReason,
      departureHttpStatusCounts,
      departureErrorsSample,
      historyHttpStatusCounts,
      historyErrorsSample,
      liveHttpStatusCounts,
      liveErrorsSample,
    },
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(store, null, 2), "utf8");
  console.log(
    `Confirmées : ${store.counter.decemberDelivered} (YTD ${store.counter.ytdDelivered}/${ANNUAL_TARGET}) | ` +
    `Ferry incoming : ${store.counter.incomingFerryFlights} | ` +
    `Départs lus : ${departuresSeen} | Checks 1er vol : ${historyChecksUsed} ` +
    `(${historyFilteredOut} écartés, ${historyCheckFailed} erreurs, ${store.stats.pendingChecksRemaining} en attente) | ` +
    `Nouveaux 1ers vols : ${candidatesAdded} (total : ${store.stats.totalFirstFlightCandidates}) | ` +
    `Crédits restants : ${store.quota.remainingReported ?? "n/d"}` +
    (stoppedReason ? ` | arrêt : ${stoppedReason}` : "")
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
