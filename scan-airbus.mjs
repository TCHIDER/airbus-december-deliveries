import fs from "node:fs";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";
const HEXDB_URL = "https://hexdb.io/api/v1/aircraft";
const BSKY_FEED_URL = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed";
const OUTPUT_FILE = "deliveries-december.json";

const BASELINE_BEFORE_DEC = 709;
const ANNUAL_TARGET = 870;
const DEC_START_ISO = "2026-12-01T00:00:00.000Z";

const DAILY_REQUEST_LIMIT = 4000;
const DAILY_SAFE_CAP = 3950;

const ZONES = [
  { code: "TLS", label: "Toulouse", lamin: 43.45, lomin: 1.15, lamax: 43.80, lomax: 1.60 },
  { code: "HAM", label: "Hambourg (XFW/HAM)", lamin: 53.40, lomin: 9.65, lamax: 53.75, lomax: 10.15 },
  { code: "MIR", label: "Mirabel (YMX)", lamin: 45.55, lomin: -74.20, lamax: 45.85, lomax: -73.85 },
  { code: "TIA", label: "Tianjin (TSN)", lamin: 38.95, lomin: 117.15, lamax: 39.30, lomax: 117.60 },
  { code: "MOB", label: "Mobile (BFM)", lamin: 30.50, lomin: -88.25, lamax: 30.80, lomax: -87.90 },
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

function createEmptyStore() {
  return {
    updatedAt: null,
    counter: {},
    decemberDeliveriesByMsn: { ...INITIAL_DEC_DELIVERIES },
    quota: {
      day: new Date().toISOString().slice(0, 10),
      usedToday: 0,
      dailyLimit: DAILY_REQUEST_LIMIT,
      safeCap: DAILY_SAFE_CAP,
    },
    icaoMetaCache: {},
    aircraftByIcao: {},
    transitions: [],
    latestActiveSnapshots: [],
    totalTrackedAircraft: 0,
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
    if (!parsed.aircraftByIcao) parsed.aircraftByIcao = {};
    if (!Array.isArray(parsed.transitions)) parsed.transitions = [];
    if (!Array.isArray(parsed.latestActiveSnapshots)) parsed.latestActiveSnapshots = [];
    if (!parsed.counter) parsed.counter = {};

    // Garantit que les 32 livraisons initiales sont toujours conservées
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
  let oldestSeen = "";

  while (pages < 35 && !reachedBeforeDec) {
    const url = new URL(BSKY_FEED_URL);
    url.searchParams.set("actor", actor);
    url.searchParams.set("filter", "posts_no_replies");
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);

    const res = await fetch(url.toString(), { headers: { Accept: "application/json" } });
    if (!res.ok) {
      console.warn(`Flux ${actor} indisponible (HTTP ${res.status})`);
      return { ok: false, scannedPosts, oldestSeen };
    }

    const data = await res.json();
    const feed = Array.isArray(data.feed) ? data.feed : [];
    if (feed.length === 0) break;

    for (const item of feed) {
      if (item.reason) continue;
      const record = item.post?.record;
      const createdAt = record?.createdAt || "";
      if (!createdAt) continue;

      scannedPosts += 1;
      oldestSeen = createdAt;

      if (createdAt < DEC_START_ISO) {
        reachedBeforeDec = true;
        break;
      }

      const parsed = parseDeliveryPost(record.text, createdAt, item.post?.uri, actor);
      if (parsed) {
        const finalReg = parsed.registrations !== "—"
          ? parsed.registrations.split(" → ").pop().trim()
          : "";

        const existingEntry = Object.values(store.decemberDeliveriesByMsn).find(
          (e) =>
            e.key === parsed.key ||
            (finalReg && String(e.registrations || "").toUpperCase().includes(finalReg))
        );

        if (!existingEntry) {
          store.decemberDeliveriesByMsn[parsed.key] = parsed;
        } else if (existingEntry.msn === "—" && parsed.msn !== "—") {
          existingEntry.msn = parsed.msn;
        }
      }
    }

    cursor = data.cursor || null;
    if (!cursor) break;
    pages += 1;
    await new Promise((r) => setTimeout(r, 150));
  }

  return { ok: true, scannedPosts, oldestSeen };
}

async function syncDecemberDeliveries(store) {
  const candidates = ["aviation.flights", "aviation-flights.bsky.social"];
  for (const actor of candidates) {
    try {
      const result = await syncFromBskyActor(actor, store);
      if (result.ok && result.scannedPosts > 0) {
        console.log(`Sync ${actor} : ${result.scannedPosts} posts lus (jusqu'au ${result.oldestSeen || "n/a"}).`);
        return;
      }
    } catch (err) {
      console.warn(`Erreur sync ${actor} :`, err.message);
    }
  }
}

function computeCounter(store, nowIso) {
  const deliveries = Object.values(store.decemberDeliveriesByMsn || {});
  const decemberDelivered = deliveries.length;
  const ytdDelivered = BASELINE_BEFORE_DEC + decemberDelivered;
  const decemberTarget = ANNUAL_TARGET - BASELINE_BEFORE_DEC; // 161
  const remainingToTarget = Math.max(0, ANNUAL_TARGET - ytdDelivered);

  const now = new Date(nowIso);
  const isDec2026 = now.getUTCFullYear() === 2026 && now.getUTCMonth() === 11;
  const dayOfMonth = isDec2026 ? now.getUTCDate() : 31;
  const remainingDaysInDec = isDec2026 ? Math.max(1, 31 - dayOfMonth + 1) : 1;

  const actualDailyPace = Number((decemberDelivered / Math.max(1, dayOfMonth)).toFixed(2));
  const requiredDailyPace = Number((remainingToTarget / remainingDaysInDec).toFixed(2));
  const annualProgressPct = Number(((ytdDelivered / ANNUAL_TARGET) * 100).toFixed(1));
  const decProgressPct = Number(((decemberDelivered / decemberTarget) * 100).toFixed(1));

  store.counter = {
    baselineBeforeDec: BASELINE_BEFORE_DEC,
    annualTarget: ANNUAL_TARGET,
    decemberTarget,
    decemberDelivered,
    ytdDelivered,
    remainingToTarget,
    annualProgressPct,
    decProgressPct,
    dayOfMonth,
    remainingDaysInDec,
    actualDailyPace,
    requiredDailyPace,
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

async function getAircraftMeta(icao24, cache) {
  if (cache[icao24] && cache[icao24].checkedAt) {
    return cache[icao24];
  }

  try {
    const res = await fetch(`${HEXDB_URL}/${icao24}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      const fallback = { checkedAt: new Date().toISOString(), owner: "", registration: "", type: "", msn: "" };
      cache[icao24] = fallback;
      return fallback;
    }
    const data = await res.json();
    const meta = {
      checkedAt: new Date().toISOString(),
      owner: String(data.RegisteredOwners || "").trim(),
      registration: String(data.Registration || "").trim().toUpperCase(),
      type: String(data.Type || data.ICAOTypeCode || "").trim().toUpperCase(),
      msn: String(data.SerialNumber || "").trim(),
    };
    cache[icao24] = meta;
    return meta;
  } catch {
    return { checkedAt: null, owner: "", registration: "", type: "", msn: "" };
  }
}

function normAlnum(val) {
  return String(val || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function isA220Bcs3(meta) {
  const t = String(meta?.type || "").toUpperCase();
  return t.includes("BCS3") || t.includes("A220") || t.includes("220-300") || t.includes("BD500");
}

function matchesZoneAirbusFilter(zoneCode, callsign, meta) {
  const cs = normAlnum(callsign);
  const reg = normAlnum(meta?.registration);
  const cleanMsn = normAlnum(meta?.msn);

  const baseCallsignMatch =
    Boolean(cs) &&
    (cs.startsWith("AIB") ||
      cs.startsWith("FW") ||
      (cleanMsn && cs.startsWith(cleanMsn)) ||
      /^\d{4,5}[A-Z0-9]*$/.test(cs));

  if (zoneCode === "HAM") {
    const dAMatch = cs.startsWith("DA") || reg.startsWith("DA");
    return baseCallsignMatch || dAMatch;
  }

  if (zoneCode === "MIR") {
    const mirSpecificMatch =
      (reg.startsWith("CF") || cs.startsWith("CF")) &&
      cs.startsWith("ABK") &&
      isA220Bcs3(meta);
    return baseCallsignMatch || mirSpecificMatch;
  }

  return baseCallsignMatch;
}

function isAirbusOwner(zoneCode, callsign, meta) {
  const owner = String(meta?.owner || "").toUpperCase();
  const reg = normAlnum(meta?.registration);
  const cs = normAlnum(callsign);

  if (owner) return owner.includes("AIRBUS");

  if (reg.startsWith("FW") || cs.startsWith("AIB") || cs.startsWith("FW")) return true;
  if (zoneCode === "HAM" && (reg.startsWith("DA") || cs.startsWith("DA"))) return true;
  if (zoneCode === "MIR" && (reg.startsWith("CF") || cs.startsWith("CF")) && cs.startsWith("ABK") && isA220Bcs3(meta)) {
    return true;
  }
  return false;
}

async function fetchZoneStates(zone, token) {
  const url = `${STATES_URL}?lamin=${zone.lamin}&lomin=${zone.lomin}&lamax=${zone.lamax}&lomax=${zone.lomax}`;
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { headers });
  if (res.status === 429) {
    console.warn(`Rate limit 429 sur ${zone.code}`);
    return [];
  }
  if (!res.ok) {
    throw new Error(`Erreur OpenSky ${zone.code} (${res.status})`);
  }

  const data = await res.json();
  return Array.isArray(data.states) ? data.states : [];
}

async function main() {
  const store = loadStore();
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  if (!store.quota || store.quota.day !== today) {
    store.quota = { day: today, usedToday: 0, dailyLimit: DAILY_REQUEST_LIMIT, safeCap: DAILY_SAFE_CAP };
  }

  await syncDecemberDeliveries(store);
  computeCounter(store, nowIso);

  const token = await getAccessToken();
  const activeSnapshots = [];

  for (const zone of ZONES) {
    if (store.quota.usedToday + 1 > DAILY_SAFE_CAP) {
      console.warn(`Plafond journalier atteint (${DAILY_SAFE_CAP}/${DAILY_REQUEST_LIMIT}).`);
      break;
    }

    store.quota.usedToday += 1;
    const states = await fetchZoneStates(zone, token);

    for (const s of states) {
      const icao24 = String(s[0] || "").trim().toLowerCase();
      if (!icao24) continue;

      const callsign = String(s[1] || "").trim().toUpperCase();
      const lon = s[5];
      const lat = s[6];
      const onGround = Boolean(s[7]);
      const geoAltitude = s[13];
      const isAirborne = !onGround && typeof geoAltitude === "number" && geoAltitude > 100;

      const alreadyTracked = Boolean(store.aircraftByIcao[icao24]);
      const meta = await getAircraftMeta(icao24, store.icaoMetaCache);

      const validFilter = matchesZoneAirbusFilter(zone.code, callsign, meta);
      const validCompany = isAirbusOwner(zone.code, callsign, meta);

      if (!alreadyTracked && (!validFilter || !validCompany)) {
        continue;
      }

      if (!alreadyTracked) {
        store.aircraftByIcao[icao24] = {
          icao24,
          registration: meta.registration || "",
          msn: meta.msn || "",
          type: meta.type || "",
          owner: meta.owner || "Airbus",
          firstSeen: nowIso,
          lastSeen: nowIso,
          firstZone: zone.code,
          lastZone: zone.code,
          lastCallsign: callsign,
          callsignHistory: callsign ? [callsign] : [],
          airborneSeen: isAirborne,
        };
      } else {
        const rec = store.aircraftByIcao[icao24];
        if (!rec.registration && meta.registration) rec.registration = meta.registration;
        if (!rec.msn && meta.msn) rec.msn = meta.msn;
        if (!rec.type && meta.type) rec.type = meta.type;
        if (meta.owner) rec.owner = meta.owner;

        if (callsign && rec.lastCallsign && callsign !== rec.lastCallsign) {
          store.transitions.push({
            detectedAt: nowIso,
            icao24,
            registration: rec.registration || "",
            msn: rec.msn || "",
            type: rec.type || "",
            zone: zone.code,
            fromCallsign: rec.lastCallsign,
            toCallsign: callsign,
          });
        }

        if (callsign && !rec.callsignHistory.includes(callsign)) {
          rec.callsignHistory.push(callsign);
        }

        rec.lastSeen = nowIso;
        rec.lastZone = zone.code;
        if (callsign) rec.lastCallsign = callsign;
        if (isAirborne) rec.airborneSeen = true;
      }

      activeSnapshots.push({
        zone: zone.code,
        icao24,
        registration: meta.registration || "",
        msn: meta.msn || "",
        type: meta.type || "",
        owner: meta.owner || "Airbus",
        callsign,
        lat,
        lon,
        onGround,
        geoAltitude,
        seenAt: nowIso,
      });
    }

    await new Promise((r) => setTimeout(r, 350));
  }

  store.updatedAt = nowIso;
  store.latestActiveSnapshots = activeSnapshots;
  store.totalTrackedAircraft = Object.keys(store.aircraftByIcao).length;

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(store, null, 2), "utf8");
  console.log(
    `Somme décembre : ${store.counter.decemberDelivered} | Total 2026 : ${store.counter.ytdDelivered}/${ANNUAL_TARGET} | Manquants : ${store.counter.remainingToTarget}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
