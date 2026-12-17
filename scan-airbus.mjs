import fs from "node:fs/promises";
import path from "node:path";

const OUTPUT_PATH = process.env.DELIVERIES_JSON_PATH || "./deliveries-december.json";

// Codes OACI des programmes Airbus commerciaux actuellement en production
const PRODUCTION_AIRBUS_TYPE_CODES = new Set([
  "BCS1", // A220-100
  "BCS3", // A220-300
  "A19N", // A319neo
  "A20N", // A320neo
  "A21N", // A321neo / XLR
  "A338", // A330-800
  "A339", // A330-900
  "A359", // A350-900
  "A35K", // A350-1000
  "A35F", // A350F
]);

const DEFAULT_SAFE_CAP = Number(process.env.DAILY_SAFE_CAP || 8000);
const DEFAULT_DAILY_LIMIT = Number(process.env.DAILY_REQUEST_LIMIT || 10000);

function normalizeCode(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function isProductionAirbusMeta(meta) {
  if (!meta || typeof meta !== "object") return false;
  const typeCode = normalizeCode(meta.typeCode);
  return PRODUCTION_AIRBUS_TYPE_CODES.has(typeCode);
}

function purgeNonProductionCache(state) {
  if (state.icaoMetaCache && typeof state.icaoMetaCache === "object") {
    for (const [icao24, meta] of Object.entries(state.icaoMetaCache)) {
      if (meta?.indexed && !isProductionAirbusMeta(meta)) {
        delete state.icaoMetaCache[icao24];
      }
    }
  }

  if (state.pendingFirstFlightChecks && typeof state.pendingFirstFlightChecks === "object") {
    for (const [icao24, entry] of Object.entries(state.pendingFirstFlightChecks)) {
      const cachedMeta = state.icaoMetaCache?.[icao24];
      if (cachedMeta?.indexed && !isProductionAirbusMeta(cachedMeta)) {
        delete state.pendingFirstFlightChecks[icao24];
      } else if (typeof entry?.callsign === "string" && entry.callsign.trim() === "") {
        // À adapter selon tes propres critères de tri
      }
    }
  }
}

async function loadState(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      counter: parsed.counter || {},
      decemberDeliveriesByMsn: parsed.decemberDeliveriesByMsn || {},
      firstFlightCandidates: parsed.firstFlightCandidates || {},
      pendingFirstFlightChecks: parsed.pendingFirstFlightChecks || {},
      aircraftHistoryCache: parsed.aircraftHistoryCache || {},
      quota: {
        day: parsed.quota?.day || new Date().toISOString().slice(0, 10),
        usedToday: Number(parsed.quota?.usedToday || 0),
        remainingReported: parsed.quota?.remainingReported ?? null,
        dailyLimit: Number(process.env.DAILY_REQUEST_LIMIT || parsed.quota?.dailyLimit || DEFAULT_DAILY_LIMIT),
        safeCap: Number(process.env.DAILY_SAFE_CAP || parsed.quota?.safeCap || DEFAULT_SAFE_CAP),
      },
      icaoMetaCache: parsed.icaoMetaCache || {},
      latestActiveSnapshots: Array.isArray(parsed.latestActiveSnapshots) ? parsed.latestActiveSnapshots : [],
      stats: parsed.stats || {},
      incomingFerryFlights: parsed.incomingFerryFlights || {},
      plannedFlights: Array.isArray(parsed.plannedFlights) ? parsed.plannedFlights : [],
    };
  } catch {
    const today = new Date().toISOString().slice(0, 10);
    return {
      updatedAt: new Date().toISOString(),
      counter: {},
      decemberDeliveriesByMsn: {},
      firstFlightCandidates: {},
      pendingFirstFlightChecks: {},
      aircraftHistoryCache: {},
      quota: {
        day: today,
        usedToday: 0,
        remainingReported: null,
        dailyLimit: DEFAULT_DAILY_LIMIT,
        safeCap: DEFAULT_SAFE_CAP,
      },
      icaoMetaCache: {},
      latestActiveSnapshots: [],
      stats: {},
      incomingFerryFlights: {},
      plannedFlights: [],
    };
  }
}

async function fetchAircraftMeta(icao24, state) {
  const key = String(icao24 || "").trim().toLowerCase();
  if (!key) return null;

  if (state.icaoMetaCache[key]) {
    return state.icaoMetaCache[key];
  }

  // Remplace cette URL par ta source de métadonnées (ex. HexDB)
  const url = `https://hexdb.io/api/v1/aircraft/${encodeURIComponent(key)}`;
  const res = await fetch(url);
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
    state.icaoMetaCache[key] = fallback;
    return fallback;
  }

  const data = await res.json();
  const meta = {
    v: 2,
    checkedAt: new Date().toISOString(),
    indexed: Boolean(data?.ICAOTypeCode || data?.Registration),
    manufacturer: data?.Manufacturer || "",
    owner: data?.RegisteredOwners || "",
    registration: normalizeCode(data?.Registration || ""),
    type: data?.Type || "",
    typeCode: normalizeCode(data?.ICAOTypeCode || ""),
    msn: data?.SerialNumber || "",
  };

  state.icaoMetaCache[key] = meta;
  return meta;
}

async function main() {
  const state = await loadState(OUTPUT_PATH);
  const today = new Date().toISOString().slice(0, 10);

  if (state.quota.day !== today) {
    state.quota.day = today;
    state.quota.usedToday = 0;
  }

  purgeNonProductionCache(state);

  state.stats.diagnostic = {
    hasClientId: Boolean(process.env.OPENSKY_CLIENT_ID),
    hasClientSecret: Boolean(process.env.OPENSKY_CLIENT_SECRET),
    hasOAuthToken: Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET),
    tokenError: null,
    stoppedReason: null,
    departureHttpStatusCounts: {},
    departureErrorsSample: [],
    historyHttpStatusCounts: {},
    historyErrorsSample: [],
    liveHttpStatusCounts: {},
    liveErrorsSample: [],
  };

  if (state.quota.usedToday >= state.quota.safeCap) {
    state.stats.diagnostic.stoppedReason = `DAILY_SAFE_CAP atteint (${state.quota.usedToday}/${state.quota.safeCap})`;
  } else {
    // Exemple d'application du filtre sur les candidats en attente :
    for (const icao24 of Object.keys(state.pendingFirstFlightChecks)) {
      const meta = await fetchAircraftMeta(icao24, state);
      if (!isProductionAirbusMeta(meta)) {
        delete state.pendingFirstFlightChecks[icao24];
      }
    }
  }

  purgeNonProductionCache(state);
  state.updatedAt = new Date().toISOString();
  state.stats.pendingChecksRemaining = Object.keys(state.pendingFirstFlightChecks).length;

  await fs.mkdir(path.dirname(path.resolve(OUTPUT_PATH)), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(state, null, 2), "utf8");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
