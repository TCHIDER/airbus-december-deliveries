import fs from "node:fs";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";
const DEPARTURES_URL = "https://opensky-network.org/api/flights/departure";
const AIRCRAFT_FLIGHTS_URL = "https://opensky-network.org/api/flights/aircraft";
const HEXDB_URL = "https://hexdb.io/api/v1/aircraft";
const BSKY_FEED_URL = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed";
const OUTPUT_FILE = "deliveries-december.json";

const BASELINE_BEFORE_DEC = 709;
const ANNUAL_TARGET = 870;
const DEC_START_ISO = "2026-12-01T00:00:00.000Z";

const DAILY_REQUEST_LIMIT = 4000;
const DAILY_SAFE_CAP = 3900;
const MAX_HISTORY_CHECKS_PER_RUN = 100;
const DEPARTURE_LOOKBACK_SEC = 48 * 3600; // 48 h pour rattraper les délais d'ingestion batch OpenSky
const HISTORY_LOOKBACK_SEC = 29 * 86400; // 29 j (sous la limite de 30 j d'OpenSky)

// 5 sites d'assemblage / livraison Airbus (boîte XFW resserrée sur EDHI pour exclure EDDH)
const AIRBUS_SITES = [
  { code: "TLS", icao: "LFBO", label: "Toulouse", lamin: 43.45, lomin: 1.15, lamax: 43.80, lomax: 1.60 },
  { code: "XFW", icao: "EDHI", label: "Hambourg-Finkenwerder", lamin: 53.50, lomin: 9.75, lamax: 53.57, lomax: 9.92 },
  { code: "YMX", icao: "CYMX", label: "Mirabel", lamin: 45.55, lomin: -74.20, lamax: 45.85, lomax: -73.85 },
  { code: "TSN", icao: "ZBTJ", label: "Tianjin", lamin: 38.95, lomin: 117.15, lamax: 39.30, lomax: 117.60 },
  { code: "BFM", icao: "KBFM", label: "Mobile", lamin: 30.50, lomin: -88.25, lamax: 30.80, lomax: -87.90 },
];

// Base permanente des 32 livraisons confirmées du 01/12 au 14/12/2026 (@NikPhillips666)
const INITIAL_DEC_DELIVERIES = {
  "REG-N74756": {
    key: "REG-N74756",
    msn: "—",
    type: "A321NX",
    registrations: "N74756",
    airline: "United Airlines",
    route: "TLS → United Airlines",
    deliveredAt: "2026-12-14T15:35:42.000Z",
    summary: "On delivery to United Airlines is Airbus A321NX, N74756, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2132499780974919761",
  },
  "REG-HB-IFB": {
    key: "REG-HB-IFB",
    msn: "—",
    type: "A350-900",
    registrations: "HB-IFB",
    airline: "Swiss",
    route: "TLS → Swiss",
    deliveredAt: "2026-12-14T15:33:04.000Z",
    summary: "On delivery to Swiss is Airbus A350-900, HB-IFB, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2132499119243436032",
  },
  "REG-HZ-RXFA": {
    key: "REG-HZ-RXFA",
    msn: "—",
    type: "A321NX",
    registrations: "HZ-RXFA",
    airline: "Riyadh Air",
    route: "XFW → Riyadh Air",
    deliveredAt: "2026-12-14T11:31:04.000Z",
    summary: "On delivery to Riyadh Air is Airbus A321NX, HZ-RXFA, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2132438217874125176",
  },
  "REG-B-32UD": {
    key: "REG-B-32UD",
    msn: "—",
    type: "A320N",
    registrations: "B-32UD",
    airline: "China Express Airlines",
    route: "TLS → China Express Airlines",
    deliveredAt: "2026-12-13T13:48:06.000Z",
    summary: "On delivery to China Express Airlines is Airbus A320N, B-32UD, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2132110314238087535",
  },
  "REG-B-32T1": {
    key: "REG-B-32T1",
    msn: "—",
    type: "A320N",
    registrations: "B-32T1",
    airline: "China Express Airlines",
    route: "TLS → China Express Airlines",
    deliveredAt: "2026-12-13T13:47:33.000Z",
    summary: "On delivery to China Express Airlines is Airbus A320N, B-32T1, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2132110178699121047",
  },
  "REG-C-GXBS": {
    key: "REG-C-GXBS",
    msn: "—",
    type: "A321NY(XLR)",
    registrations: "C-GXBS",
    airline: "Air Canada",
    route: "XFW → Air Canada",
    deliveredAt: "2026-12-12T13:24:28.000Z",
    summary: "On delivery to Air Canada is Airbus A321NY(XLR), C-GXBS, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2131741981592203370",
  },
  "REG-VT-NHY": {
    key: "REG-VT-NHY",
    msn: "—",
    type: "A321NX",
    registrations: "VT-NHY",
    airline: "IndiGo",
    route: "XFW → IndiGo",
    deliveredAt: "2026-12-12T13:22:01.000Z",
    summary: "On delivery to IndiGo is Airbus A321NX, VT-NHY, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2131741363557544419",
  },
  "REG-PR-ANR": {
    key: "REG-PR-ANR",
    msn: "—",
    type: "A330-900",
    registrations: "PR-ANR",
    airline: "Azul",
    route: "TLS → Azul",
    deliveredAt: "2026-12-12T13:21:18.000Z",
    summary: "On delivery to Azul is Airbus A330-900, PR-ANR, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131741181964939350",
  },
  "REG-N3327J": {
    key: "REG-N3327J",
    msn: "—",
    type: "A220-300",
    registrations: "N3327J",
    airline: "JetBlue",
    route: "BFM → JetBlue",
    deliveredAt: "2026-12-11T22:01:31.000Z",
    summary: "On delivery to JetBlue is Airbus A220-300, N3327J, from Mobile",
    postUrl: "https://x.com/NikPhillips666/status/2131509711711220143",
  },
  "REG-TC-LRM": {
    key: "REG-TC-LRM",
    msn: "—",
    type: "A321NX",
    registrations: "TC-LRM",
    airline: "Turkish Airlines",
    route: "XFW → Turkish Airlines",
    deliveredAt: "2026-12-11T19:28:45.000Z",
    summary: "On delivery to Turkish Airlines is Airbus A321NX, TC-LRM, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2131471267119177945",
  },
  "REG-B-32UH": {
    key: "REG-B-32UH",
    msn: "—",
    type: "A320N",
    registrations: "B-32UH",
    airline: "Colorful Guizhou Airlines",
    route: "TLS → Colorful Guizhou Airlines",
    deliveredAt: "2026-12-11T19:03:49.000Z",
    summary: "On delivery to Colorful Guizhou Airlines is Airbus A320N, B-32UH, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131464992129958322",
  },
  "REG-CS-TVU": {
    key: "REG-CS-TVU",
    msn: "—",
    type: "A320N",
    registrations: "CS-TVU",
    airline: "TAP Air Portugal",
    route: "XFW → TAP Air Portugal",
    deliveredAt: "2026-12-11T19:03:14.000Z",
    summary: "On delivery to TAP Air Portugal is Airbus A320 N, CS-TVU, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2131464846721860092",
  },
  "REG-OH-LWU": {
    key: "REG-OH-LWU",
    msn: "—",
    type: "A350-900",
    registrations: "OH-LWU",
    airline: "Finnair",
    route: "TLS → Finnair",
    deliveredAt: "2026-12-11T16:17:32.000Z",
    summary: "On delivery to Finnair is Airbus A350-900, OH-LWU, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131423143793185170",
  },
  "REG-OD-MEH": {
    key: "REG-OD-MEH",
    msn: "—",
    type: "A330-900",
    registrations: "OD-MEH",
    airline: "MEA",
    route: "TLS → MEA",
    deliveredAt: "2026-12-11T14:43:45.000Z",
    summary: "On delivery to MEA is Airbus A330-900, OD-MEH, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131399544147464643",
  },
  "REG-9K-CBM": {
    key: "REG-9K-CBM",
    msn: "—",
    type: "A320N",
    registrations: "9K-CBM",
    airline: "Jazeera Airways",
    route: "TLS → Jazeera Airways",
    deliveredAt: "2026-12-11T13:37:12.000Z",
    summary: "On delivery to Jazeera Airways is Airbus A320N, 9K-CBM, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131382795087892886",
  },
  "REG-N74755": {
    key: "REG-N74755",
    msn: "—",
    type: "A321NX",
    registrations: "N74755",
    airline: "United Airlines",
    route: "TLS → United Airlines",
    deliveredAt: "2026-12-11T11:39:24.000Z",
    summary: "On delivery to United Airlines is Airbus A321NX, N74755, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131353149567008966",
  },
  "REG-N310NY": {
    key: "REG-N310NY",
    msn: "—",
    type: "A321NY(XLR)",
    registrations: "N310NY",
    airline: "American Airlines",
    route: "XFW → American Airlines",
    deliveredAt: "2026-12-11T11:38:50.000Z",
    summary: "On delivery to American Airlines is Airbus A321NY(XLR), N310NY, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2131353009192100200",
  },
  "REG-AP-PAU": {
    key: "REG-AP-PAU",
    msn: "—",
    type: "A320N",
    registrations: "AP-PAU",
    airline: "airblue",
    route: "TLS → airblue",
    deliveredAt: "2026-12-11T01:17:21.000Z",
    summary: "On delivery to airblue is Airbus A320N, AP-PAU, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131196606578139284",
  },
  "REG-VH-X4T": {
    key: "REG-VH-X4T",
    msn: "—",
    type: "A220-300",
    registrations: "VH-X4T",
    airline: "QantasLink",
    route: "YMX → QantasLink",
    deliveredAt: "2026-12-11T01:15:17.000Z",
    summary: "On delivery to QantasLink is Airbus A220-300, VH-X4T, from Montreal",
    postUrl: "https://x.com/NikPhillips666/status/2131196088417730975",
  },
  "REG-HL8777": {
    key: "REG-HL8777",
    msn: "—",
    type: "A321NX",
    registrations: "HL8777",
    airline: "Jin Air",
    route: "TLS → Jin Air",
    deliveredAt: "2026-12-11T01:13:56.000Z",
    summary: "On delivery Jin Air is Airbus A321NX, HL8777, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131195746326290527",
  },
  "REG-VT-NZD": {
    key: "REG-VT-NZD",
    msn: "—",
    type: "A320N",
    registrations: "VT-NZD",
    airline: "IndiGo",
    route: "TLS → IndiGo",
    deliveredAt: "2026-12-11T01:13:06.000Z",
    summary: "On delivery to IndiGo is Airbus A320 N, VT-NZD, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2131195539022873022",
  },
  "REG-VT-JRP": {
    key: "REG-VT-JRP",
    msn: "—",
    type: "A350-1000",
    registrations: "VT-JRP",
    airline: "Air India",
    route: "TLS → Air India",
    deliveredAt: "2026-12-08T19:32:45.000Z",
    summary: "On delivery to Air India is Airbus A350-1000, VT-JRP, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2130385108721123378",
  },
  "REG-N94750": {
    key: "REG-N94750",
    msn: "—",
    type: "A321NX",
    registrations: "N94750",
    airline: "United Airlines",
    route: "XFW → United Airlines",
    deliveredAt: "2026-12-03T12:08:57.000Z",
    summary: "On delivery to United Airlines is Airbus A321NX, N94750, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2128461486053884383",
  },
  "REG-N277BZ": {
    key: "REG-N277BZ",
    msn: "—",
    type: "A220-300",
    registrations: "N277BZ",
    airline: "Breeze Airways",
    route: "BFM → Breeze Airways",
    deliveredAt: "2026-12-02T17:03:27.000Z",
    summary: "On delivery to Breeze Airways is Airbus A220-300, N277BZ, from Mobile",
    postUrl: "https://x.com/NikPhillips666/status/2128173208675164176",
  },
  "REG-CC-DOF": {
    key: "REG-CC-DOF",
    msn: "—",
    type: "A320N",
    registrations: "CC-DOF",
    airline: "JetSMART",
    route: "BFM → JetSMART",
    deliveredAt: "2026-12-01T19:53:37.000Z",
    summary: "On delivery to JetSMART is Airbus A320N, CC-DOF, from Mobile",
    postUrl: "https://x.com/NikPhillips666/status/2127853646042071483",
  },
  "REG-TF-IAI": {
    key: "REG-TF-IAI",
    msn: "—",
    type: "A321NX",
    registrations: "TF-IAI",
    airline: "Icelandair",
    route: "XFW → Icelandair",
    deliveredAt: "2026-12-01T17:58:31.000Z",
    summary: "On delivery to Icelandair is Airbus A321NX, TF-IAI, from Hamburg",
    postUrl: "https://x.com/NikPhillips666/status/2127824678412841279",
  },
  "REG-9A-CAY": {
    key: "REG-9A-CAY",
    msn: "—",
    type: "A220-300",
    registrations: "9A-CAY",
    airline: "Croatia Airlines",
    route: "YMX → Croatia Airlines",
    deliveredAt: "2026-12-01T13:58:56.000Z",
    summary: "On delivery to Croatia Airlines is Airbus A220-300, 9A-CAY, from Montreal",
    postUrl: "https://x.com/NikPhillips666/status/2127764388564406699",
  },
  "REG-TC-LHM": {
    key: "REG-TC-LHM",
    msn: "—",
    type: "A350-900",
    registrations: "TC-LHM",
    airline: "Turkish Airlines",
    route: "TLS → Turkish Airlines",
    deliveredAt: "2026-12-01T13:58:06.000Z",
    summary: "On delivery to Turkish Airlines is Airbus A350-900, TC-LHM, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2127764177057927620",
  },
  "REG-B-32UC": {
    key: "REG-B-32UC",
    msn: "—",
    type: "A320N",
    registrations: "B-32UC",
    airline: "China Express Airlines",
    route: "TLS → China Express Airlines",
    deliveredAt: "2026-12-01T13:57:28.000Z",
    summary: "On delivery to China Express Airlines is Airbus A320N, B-32UC, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2127764016290267557",
  },
  "REG-B-32UE": {
    key: "REG-B-32UE",
    msn: "—",
    type: "A320N",
    registrations: "B-32UE",
    airline: "West Air",
    route: "TLS → West Air",
    deliveredAt: "2026-12-01T13:56:49.000Z",
    summary: "On delivery to West Air is Airbus A320N, B-32UE, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2127763855157694750",
  },
  "REG-A9C-TJ": {
    key: "REG-A9C-TJ",
    msn: "—",
    type: "A320N",
    registrations: "A9C-TJ",
    airline: "Gulf Air",
    route: "TLS → Gulf Air",
    deliveredAt: "2026-12-01T12:16:50.000Z",
    summary: "On delivery to Gulf Air is Airbus A320N, A9C-TJ, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2127738692681036232",
  },
  "REG-OE-LUJ": {
    key: "REG-OE-LUJ",
    msn: "—",
    type: "A320N",
    registrations: "OE-LUJ",
    airline: "easyJet",
    route: "TLS → easyJet",
    deliveredAt: "2026-12-01T12:15:56.000Z",
    summary: "On delivery to easyJet is Airbus A320N, OE-LUJ, from Toulouse",
    postUrl: "https://x.com/NikPhillips666/status/2127738466012205339",
  },
};

function normAlnum(val) {
  return String(val || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function createEmptyStore() {
  return {
    updatedAt: null,
    counter: {},
    decemberDeliveriesByMsn: { ...INITIAL_DEC_DELIVERIES },
    firstFlightCandidates: {},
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
    stats: { lastHistoryChecks: 0, lastCandidatesAdded: 0, lastDeparturesSeen: 0 },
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
    if (!parsed.firstFlightCandidates) parsed.firstFlightCandidates = {};
    if (!parsed.aircraftHistoryCache) parsed.aircraftHistoryCache = {};
    if (!Array.isArray(parsed.latestActiveSnapshots)) parsed.latestActiveSnapshots = [];
    if (!parsed.counter) parsed.counter = {};
    if (!parsed.stats) parsed.stats = {};

    for (const [key, item] of Object.entries(INITIAL_DEC_DELIVERIES)) {
      if (!parsed.decemberDeliveriesByMsn[key]) {
        parsed.decemberDeliveriesByMsn[key] = { ...item };
      }
    }
    return parsed;
  } catch (err) {
    console.warn("Fichier JSON existant illisible, réinitialisation :", err.message);
    return createEmptyStore();
  }
}

function isAlreadyConfirmed(store, registration) {
  const regNorm = normAlnum(registration);
  if (!regNorm) return false;
  return Object.values(store.decemberDeliveriesByMsn || {}).some((d) => {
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

    const res = await fetch(url.toString(), { headers: { Accept: "application/json" } });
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

  // Compte aussi les nouveaux 1ers vols détectés non encore présents dans la liste confirmée
  const unconfirmedFirstFlights = Object.values(store.firstFlightCandidates || {}).filter(
    (c) => !isAlreadyConfirmed(store, c.registration)
  ).length;

  store.counter = {
    baselineBeforeDec: BASELINE_BEFORE_DEC,
    annualTarget: ANNUAL_TARGET,
    decemberTarget,
    decemberDelivered,
    unconfirmedFirstFlights,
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

async function getAccessToken() {
  const clientId = process.env.OPENSKY_CLIENT_ID;
  const clientSecret = process.env.OPENSKY_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;

  try {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    });
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.access_token || null;
  } catch {
    return null;
  }
}

function recordQuotaHeaders(res, store) {
  const rem = res.headers.get("x-rate-limit-remaining");
  if (rem !== null && !Number.isNaN(Number(rem))) {
    store.quota.remainingReported = Number(rem);
  }
}

async function getAircraftMeta(icao24, cache) {
  if (cache[icao24] && cache[icao24].v === 2) {
    return cache[icao24];
  }
  try {
    const res = await fetch(`${HEXDB_URL}/${icao24}`, {
      headers: { Accept: "application/json" },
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
    return { v: 1, checkedAt: null, indexed: false, manufacturer: "", owner: "", registration: "", type: "", typeCode: "", msn: "" };
  }
}

// Exclut les appareils encore propriété d'Airbus ainsi que les indicatifs / immat. d'essai
function isAirbusOwnedOrTest(callsign, meta) {
  const owner = String(meta?.owner || "").toUpperCase();
  const cs = normAlnum(callsign);
  const reg = normAlnum(meta?.registration);

  if (owner.includes("AIRBUS")) return true;
  if (cs.startsWith("AIB") || cs.startsWith("BGA") || cs.startsWith("ABK") || cs.startsWith("FW")) return true;
  if (
    reg.startsWith("FWW") ||
    reg.startsWith("FWZ") ||
    reg.startsWith("DAV") ||
    reg.startsWith("DAY") ||
    reg.startsWith("DAZ") ||
    reg.startsWith("DAX") ||
    reg.startsWith("DAU")
  ) {
    return true;
  }
  return false;
}

// Garde les familles Airbus livrées aujourd'hui OU les immatriculations neuves pas encore indexées
function isPossibleNewAirbusModel(meta) {
  const manufacturer = String(meta?.manufacturer || "").toUpperCase();
  const type = String(meta?.type || "").toUpperCase();
  const typeCode = String(meta?.typeCode || "").toUpperCase();
  const combined = `${manufacturer} ${type} ${typeCode}`.trim();

  if (!combined) return true; // Inconnu dans hexdb = profil classique d'un avion tout juste livré

  // Exclut Beluga / BelugaXL et anciennes familles hors production courante
  if (/\b(A3ST|A337|BELUGA|330-7|330-743|A300|A306|A310|A318|A340|A342|A343|A345|A346|A380|A388)\b/.test(combined)) {
    return false;
  }

  // Familles livrées en 2026 : A220, A320 (incl. neo), A330 (incl. neo), A350
  const currentAirbus = /\b(BCS1|BCS3|BD500|BD-500|A220|220-100|220-300|A19N|A20N|A21N|A319|A320|A321|A338|A339|A330|330-8|330-9|A359|A35K|A35F|A350)\b/;
  if (currentAirbus.test(combined)) return true;

  if (manufacturer && !manufacturer.includes("AIRBUS") && !manufacturer.includes("BOMBARDIER")) {
    return false;
  }
  if (type || typeCode) return false;
  return true;
}

async function fetchAirportDepartures(site, beginUnix, endUnix, token, store) {
  if (store.quota.usedToday + 1 > DAILY_SAFE_CAP) return [];
  store.quota.usedToday += 1;

  const url = `${DEPARTURES_URL}?airport=${site.icao}&begin=${beginUnix}&end=${endUnix}`;
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { headers });
  recordQuotaHeaders(res, store);

  // 404 sur OpenSky signifie simplement aucun vol trouvé sur la fenêtre
  if (res.status === 404) return [];
  if (res.status === 429) {
    console.warn(`Rate limit 429 sur départs ${site.code}`);
    return [];
  }
  if (!res.ok) {
    console.warn(`Erreur départs ${site.code} (HTTP ${res.status})`);
    return [];
  }

  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

async function fetchLiveStates(site, token, store) {
  if (store.quota.usedToday + 1 > DAILY_SAFE_CAP) return [];
  store.quota.usedToday += 1;

  const url = `${STATES_URL}?lamin=${site.lamin}&lomin=${site.lomin}&lamax=${site.lamax}&lomax=${site.lomax}`;
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { headers });
  recordQuotaHeaders(res, store);
  if (res.status === 429 || !res.ok) return [];

  const data = await res.json();
  return Array.isArray(data.states) ? data.states : [];
}

// Vérifie si l'icao24 a déjà effectué au moins un vol dans les 29 jours avant ce décollage
async function checkIsFirstFlight(icao24, flightFirstSeenUnix, token, store, budget) {
  const cached = store.aircraftHistoryCache[icao24];
  if (cached?.s === "r") return { status: "regular", cached: true };
  if (cached?.s === "f") return { status: "first_flight", cached: true };

  if (budget.checksUsed >= budget.maxChecks || store.quota.usedToday + 1 > DAILY_SAFE_CAP) {
    return { status: "deferred", cached: false };
  }
  if (store.quota.remainingReported !== null && store.quota.remainingReported < 80) {
    return { status: "deferred", cached: false };
  }

  budget.checksUsed += 1;
  store.quota.usedToday += 1;

  const end = Math.floor(flightFirstSeenUnix) - 600; // 10 min avant le décollage étudié
  const begin = end - HISTORY_LOOKBACK_SEC;

  const url = `${AIRCRAFT_FLIGHTS_URL}?icao24=${icao24}&begin=${begin}&end=${end}`;
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const res = await fetch(url, { headers });
    recordQuotaHeaders(res, store);

    if (res.status === 404) {
      store.aircraftHistoryCache[icao24] = { s: "f", n: 0, t: new Date().toISOString() };
      return { status: "first_flight", priorFlights: 0, cached: false };
    }
    if (res.status === 429) {
      budget.checksUsed = budget.maxChecks; // Stoppe les checks d'historique sur ce run
      console.warn("Rate limit 429 sur /api/flights/aircraft — reprise au prochain scan.");
      return { status: "deferred", cached: false };
    }
    if (!res.ok) {
      return { status: "deferred", cached: false };
    }

    const flights = await res.json();
    const count = Array.isArray(flights) ? flights.length : 0;
    if (count > 0) {
      store.aircraftHistoryCache[icao24] = { s: "r", n: count, t: new Date().toISOString() };
      return { status: "regular", priorFlights: count, cached: false };
    }

    store.aircraftHistoryCache[icao24] = { s: "f", n: 0, t: new Date().toISOString() };
    return { status: "first_flight", priorFlights: 0, cached: false };
  } catch {
    return { status: "deferred", cached: false };
  }
}

function upsertCandidate(store, payload) {
  const existing = store.firstFlightCandidates[payload.icao24];
  if (!existing) {
    store.firstFlightCandidates[payload.icao24] = payload;
    return true;
  }
  // Enrichit une détection radar live lorsque l'API départs confirme la destination
  if (!existing.arrivalAirport && payload.arrivalAirport) existing.arrivalAirport = payload.arrivalAirport;
  if (!existing.registration && payload.registration) existing.registration = payload.registration;
  if (!existing.owner && payload.owner) existing.owner = payload.owner;
  if (!existing.type && payload.type) existing.type = payload.type;
  if (!existing.callsign && payload.callsign) existing.callsign = payload.callsign;
  if (payload.source === "departure_api") existing.source = "departure_api";
  if (payload.firstSeenUnix && (!existing.firstSeenUnix || payload.firstSeenUnix < existing.firstSeenUnix)) {
    existing.firstSeenUnix = payload.firstSeenUnix;
    existing.departedAt = new Date(payload.firstSeenUnix * 1000).toISOString();
  }
  return false;
}

async function main() {
  const store = loadStore();
  const nowIso = new Date().toISOString();
  const nowUnix = Math.floor(Date.now() / 1000);
  const today = nowIso.slice(0, 10);

  if (!store.quota || store.quota.day !== today) {
    store.quota = {
      day: today,
      usedToday: 0,
      remainingReported: null,
      dailyLimit: DAILY_REQUEST_LIMIT,
      safeCap: DAILY_SAFE_CAP,
    };
  }

  // 1. Synchronise le fil confirmé (@aviation.flights / Bluesky) sans écraser les 32 livraisons @NikPhillips666
  await syncDecemberDeliveries(store);

  const token = await getAccessToken();
  if (!token) {
    console.warn("Pas de token OAuth OpenSky : les checks d'historique seront limités.");
  }
  const budget = {
    checksUsed: 0,
    maxChecks: token ? MAX_HISTORY_CHECKS_PER_RUN : 15,
  };

  let departuresSeen = 0;
  let candidatesAdded = 0;
  const activeSnapshots = [];

  // 2. Analyse des départs consolidés (48 h) sur les 5 sites de livraison
  for (const site of AIRBUS_SITES) {
    let departures = [];
    try {
      departures = await fetchAirportDepartures(
        site,
        nowUnix - DEPARTURE_LOOKBACK_SEC,
        nowUnix,
        token,
        store
      );
    } catch (err) {
      console.warn(`Erreur départs ${site.code} :`, err.message);
    }

    departuresSeen += departures.length;

    for (const f of departures) {
      const icao24 = String(f.icao24 || "").trim().toLowerCase();
      if (!icao24) continue;

      const callsign = String(f.callsign || "").trim().toUpperCase();
      const firstSeenUnix = Number(f.firstSeen || nowUnix);
      const arrivalAirport = String(f.estArrivalAirport || "").trim().toUpperCase();

      // Si le vol est revenu à son aéroport de départ (boucle locale), on l'exclut
      if (arrivalAirport && arrivalAirport === site.icao) {
        if (store.firstFlightCandidates[icao24] && store.firstFlightCandidates[icao24].zone === site.code) {
          delete store.firstFlightCandidates[icao24];
        }
        continue;
      }

      // Ne traite que les vols à partir du 1er décembre 2026
      if (new Date(firstSeenUnix * 1000).toISOString() < DEC_START_ISO) continue;

      // Court-circuit gratuit si cet icao24 a déjà été classé "en service régulier"
      if (store.aircraftHistoryCache[icao24]?.s === "r") continue;

      const meta = await getAircraftMeta(icao24, store.icaoMetaCache);
      if (isAirbusOwnedOrTest(callsign, meta)) continue;
      if (!isPossibleNewAirbusModel(meta)) continue;

      const history = await checkIsFirstFlight(icao24, firstSeenUnix, token, store, budget);
      if (history.status !== "first_flight") continue;

      const added = upsertCandidate(store, {
        icao24,
        zone: site.code,
        departureAirport: site.icao,
        arrivalAirport,
        registration: meta.registration || "",
        type: meta.type || meta.typeCode || "",
        owner: meta.owner || "",
        indexedInHexdb: meta.indexed,
        callsign,
        firstSeenUnix,
        departedAt: new Date(firstSeenUnix * 1000).toISOString(),
        source: "departure_api",
        detectedAt: nowIso,
      });
      if (added) candidatesAdded += 1;
    }

    await new Promise((r) => setTimeout(r, 250));
  }

  // 3. Scan radar live (attrape les décollages en cours non encore présents dans /api/flights/departure)
  for (const site of AIRBUS_SITES) {
    let states = [];
    try {
      states = await fetchLiveStates(site, token, store);
    } catch (err) {
      console.warn(`Erreur radar ${site.code} :`, err.message);
    }

    for (const s of states) {
      const icao24 = String(s[0] || "").trim().toLowerCase();
      if (!icao24) continue;

      const callsign = String(s[1] || "").trim().toUpperCase();
      const lon = s[5];
      const lat = s[6];
      const baroAltitude = s[7];
      const onGround = Boolean(s[8]); // Correction : s[8] = on_ground (s[7] = baro_altitude)
      const verticalRate = s[11];
      const geoAltitude = s[13];
      const altMeters = typeof geoAltitude === "number" ? geoAltitude : baroAltitude;

      const meta = await getAircraftMeta(icao24, store.icaoMetaCache);
      const isAirbus = isAirbusOwnedOrTest(callsign, meta);

      // Ignore les avions encore Airbus et les types clairement non-Airbus
      if (isAirbus || !isPossibleNewAirbusModel(meta)) continue;

      let statusLabel = "regular";
      const cachedHistory = store.aircraftHistoryCache[icao24];

      if (cachedHistory?.s === "f") {
        statusLabel = "first_flight";
      } else if (cachedHistory?.s === "r") {
        statusLabel = "regular";
      } else if (!onGround && (typeof verticalRate !== "number" || verticalRate >= -1)) {
        // Test d'historique uniquement si l'appareil est en vol / montée (évite les atterrissages)
        const history = await checkIsFirstFlight(icao24, nowUnix, token, store, budget);
        statusLabel = history.status === "first_flight" ? "first_flight" : "pending";
        if (history.status === "first_flight") {
          const added = upsertCandidate(store, {
            icao24,
            zone: site.code,
            departureAirport: site.icao,
            arrivalAirport: "",
            registration: meta.registration || "",
            type: meta.type || meta.typeCode || "",
            owner: meta.owner || "",
            indexedInHexdb: meta.indexed,
            callsign,
            firstSeenUnix: nowUnix,
            departedAt: nowIso,
            source: "live_radar",
            detectedAt: nowIso,
          });
          if (added) candidatesAdded += 1;
        }
      } else {
        statusLabel = "pending";
      }

      // Garde dans le radar live les 1ers vols détectés et les appareils neufs/non encore vérifiés
      if (statusLabel === "regular") continue;

      activeSnapshots.push({
        zone: site.code,
        icao24,
        registration: meta.registration || "",
        type: meta.type || meta.typeCode || "",
        owner: meta.owner || "",
        indexedInHexdb: meta.indexed,
        callsign,
        lat,
        lon,
        onGround,
        altitude: typeof altMeters === "number" ? Math.round(altMeters) : null,
        verticalRate: typeof verticalRate === "number" ? Number(verticalRate.toFixed(1)) : null,
        status: statusLabel,
        seenAt: nowIso,
      });
    }

    await new Promise((r) => setTimeout(r, 250));
  }

  // Met à jour le marqueur de confirmation sur tous les candidats détectés
  for (const cand of Object.values(store.firstFlightCandidates)) {
    cand.confirmedInFeed = isAlreadyConfirmed(store, cand.registration);
  }

  computeCounter(store, nowIso);
  store.updatedAt = nowIso;
  store.latestActiveSnapshots = activeSnapshots;
  store.stats = {
    lastDeparturesSeen: departuresSeen,
    lastHistoryChecks: budget.checksUsed,
    lastCandidatesAdded: candidatesAdded,
    totalFirstFlightCandidates: Object.keys(store.firstFlightCandidates).length,
    cachedRegularAirliners: Object.values(store.aircraftHistoryCache).filter((x) => x.s === "r").length,
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(store, null, 2), "utf8");
  console.log(
    `Confirmées : ${store.counter.decemberDelivered} (YTD ${store.counter.ytdDelivered}/${ANNUAL_TARGET}) | ` +
    `Départs lus : ${departuresSeen} | Checks 1er vol : ${budget.checksUsed} | ` +
    `Nouveaux 1ers vols ajoutés : ${candidatesAdded} (total : ${store.stats.totalFirstFlightCandidates})`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
