import fs from "node:fs";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const DEPARTURES_URL = "https://opensky-network.org/api/flights/departure";
const AIRCRAFT_FLIGHTS_URL = "https://opensky-network.org/api/flights/aircraft";
const HEXDB_URL = "https://hexdb.io/api/v1/aircraft";

const DELIVERIES_FILE = "deliveries-december.json";
const OUTPUT_FILE = "backfill-first-flights-dec.json";

const START_DATE_UTC = "2026-12-01";
// Optionnel : nb max de checks /api/flights/aircraft sur les 48 h précédant le départ (0 pour économiser le quota)
const MAX_PRIOR_48H_CHECKS = Number(process.env.MAX_PRIOR_CHECKS ?? 25);

const AIRBUS_SITES = [
  { code: "TLS", icao: "LFBO", label: "Toulouse" },
  { code: "XFW", icao: "EDHI", label: "Hambourg-Finkenwerder" },
  { code: "YMX", icao: "CYMX", label: "Mirabel" },
  { code: "TSN", icao: "ZBTJ", label: "Tianjin" },
  { code: "BFM", icao: "KBFM", label: "Mobile" },
];

function normAlnum(val) {
  return String(val || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function getDateListUtc(startIsoDate) {
  const dates = [];
  const start = new Date(`${startIsoDate}T00:00:00.000Z`);
  const now = new Date();
  // Batch OpenSky disponible jusqu'à J-1 UTC
  const yesterdayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));

  for (let d = new Date(start); d <= yesterdayUtc; d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

class TokenManager {
  constructor() {
    this.token = null;
    this.fetchedAt = 0;
  }

  async getToken() {
    const clientId = process.env.OPENSKY_CLIENT_ID;
    const clientSecret = process.env.OPENSKY_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;

    // Renouvelle avant les 30 min d'expiration
    if (this.token && Date.now() - this.fetchedAt < 25 * 60 * 1000) {
      return this.token;
    }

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
    if (!res.ok) {
      throw new Error(`Erreur OAuth OpenSky HTTP ${res.status}`);
    }
    const data = await res.json();
    this.token = data.access_token || null;
    this.fetchedAt = Date.now();
    return this.token;
  }

  invalidate() {
    this.token = null;
    this.fetchedAt = 0;
  }
}

async function openskyGet(url, tokenMgr) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await tokenMgr.getToken();
    const headers = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(url, { headers });
    if (res.status === 401 && attempt === 0 && token) {
      tokenMgr.invalidate();
      continue;
    }
    return res;
  }
  throw new Error(`Échec auth OpenSky sur ${url}`);
}

function loadConfirmedRegsAndCache() {
  const confirmedRegs = new Set();
  let metaCache = {};
  if (!fs.existsSync(DELIVERIES_FILE)) return { confirmedRegs, metaCache };

  try {
    const store = JSON.parse(fs.readFileSync(DELIVERIES_FILE, "utf8"));
    metaCache = store.icaoMetaCache || {};
    for (const d of Object.values(store.decemberDeliveriesByMsn || {})) {
      String(d.registrations || "")
        .split("→")
        .map(normAlnum)
        .filter(Boolean)
        .forEach((r) => confirmedRegs.add(r));
    }
  } catch (err) {
    console.warn("Lecture deliveries-december.json ignorée :", err.message);
  }
  return { confirmedRegs, metaCache };
}

async function getAircraftMeta(icao24, cache) {
  if (cache[icao24]?.v === 2) return cache[icao24];

  try {
    const res = await fetch(`${HEXDB_URL}/${icao24}`, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      const fb = { v: 2, indexed: false, manufacturer: "", owner: "", registration: "", type: "", typeCode: "", msn: "" };
      cache[icao24] = fb;
      return fb;
    }
    const data = await res.json();
    const meta = {
      v: 2,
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
    return { v: 1, indexed: false, manufacturer: "", owner: "", registration: "", type: "", typeCode: "", msn: "" };
  }
}

function isAirbusOwnedOrTest(callsign, meta) {
  const owner = String(meta?.owner || "").toUpperCase();
  const cs = normAlnum(callsign);
  const reg = normAlnum(meta?.registration);

  if (owner.includes("AIRBUS")) return true;
  if (cs.startsWith("AIB") || cs.startsWith("BGA") || cs.startsWith("ABK") || cs.startsWith("FW")) return true;
  if (/^(FWW|FWZ|DAV|DAY|DAZ|DAX|DAU)/.test(reg)) return true;
  return false;
}

function isPossibleNewAirbusModel(meta) {
  const combined = `${meta?.manufacturer || ""} ${meta?.type || ""} ${meta?.typeCode || ""}`.toUpperCase().trim();
  if (!combined) return true; // Non indexé = souvent appareil tout juste livré

  if (/\b(A3ST|A337|BELUGA|330-7|330-743|A300|A306|A310|A318|A340|A342|A343|A345|A346|A380|A388)\b/.test(combined)) {
    return false;
  }
  if (/\b(BCS1|BCS3|BD500|BD-500|A220|220-100|220-300|A19N|A20N|A21N|A319|A320|A321|A338|A339|A330|330-8|330-9|A359|A35K|A35F|A350)\b/.test(combined)) {
    return true;
  }
  if (meta.manufacturer && !/AIRBUS|BOMBARDIER/i.test(meta.manufacturer)) return false;
  return !(meta.type || meta.typeCode);
}

async function main() {
  const tokenMgr = new TokenManager();
  const dates = getDateListUtc(START_DATE_UTC);
  const { confirmedRegs, metaCache } = loadConfirmedRegsAndCache();

  console.log(`Rattrapage OpenSky : ${dates[0]} → ${dates[dates.length - 1]} (${dates.length} jours × ${AIRBUS_SITES.length} sites = ${dates.length * AIRBUS_SITES.length} appels).`);

  const byIcao = new Map();
  let remainingCredits = null;
  let totalCalls = 0;
  let totalDepartures = 0;
  let stoppedOn429 = false;

  // Étape 1 : Récupération de tous les départs par jour UTC strict (1 partition/appel)
  for (const day of dates) {
    if (stoppedOn429) break;
    const begin = Math.floor(Date.parse(`${day}T00:00:00.000Z`) / 1000);
    const end = begin + 86399; // 23:59:59Z -> reste dans la même journée UTC (< 24 h)

    for (const site of AIRBUS_SITES) {
      const url = `${DEPARTURES_URL}?airport=${site.icao}&begin=${begin}&end=${end}`;
      totalCalls += 1;
      const res = await openskyGet(url, tokenMgr);

      const rem = res.headers.get("x-rate-limit-remaining");
      if (rem !== null && !Number.isNaN(Number(rem))) remainingCredits = Number(rem);

      if (res.status === 429) {
        console.warn(`429 atteint sur ${site.code} (${day}) — Retry-After: ${res.headers.get("x-rate-limit-retry-after-seconds")}s`);
        stoppedOn429 = true;
        break;
      }
      if (res.status === 404) continue;
      if (!res.ok) {
        console.warn(`Erreur HTTP ${res.status} sur ${site.code} (${day})`);
        continue;
      }

      const flights = await res.json();
      if (!Array.isArray(flights)) continue;
      totalDepartures += flights.length;

      for (const f of flights) {
        const icao24 = String(f.icao24 || "").trim().toLowerCase();
        if (!icao24) continue;

        const firstSeen = Number(f.firstSeen || begin);
        const callsign = String(f.callsign || "").trim().toUpperCase();
        const estArrival = String(f.estArrivalAirport || "").trim().toUpperCase();

        // Exclut les retours locaux sur le même aéroport
        if (estArrival && estArrival === site.icao) continue;

        let entry = byIcao.get(icao24);
        if (!entry) {
          entry = {
            icao24,
            departuresCountInDec: 0,
            firstDeparture: {
              site: site.code,
              departureAirport: site.icao,
              arrivalAirport: estArrival,
              callsign,
              firstSeenUnix: firstSeen,
              departedAt: new Date(firstSeen * 1000).toISOString(),
            },
            lastDepartureAt: new Date(firstSeen * 1000).toISOString(),
          };
          byIcao.set(icao24, entry);
        }

        entry.departuresCountInDec += 1;
        if (firstSeen < entry.firstDeparture.firstSeenUnix) {
          entry.firstDeparture = {
            site: site.code,
            departureAirport: site.icao,
            arrivalAirport: estArrival,
            callsign,
            firstSeenUnix: firstSeen,
            departedAt: new Date(firstSeen * 1000).toISOString(),
          };
        }
        const iso = new Date(firstSeen * 1000).toISOString();
        if (iso > entry.lastDepartureAt) entry.lastDepartureAt = iso;
      }

      await new Promise((r) => setTimeout(r, 150));
    }
  }

  console.log(`Étape 1 terminée : ${totalDepartures} départs lus, ${byIcao.size} icao24 uniques, crédits restants : ${remainingCredits ?? "n/d"}.`);

  // Étape 2 : Filtrage gratuit via hexdb + fréquence en décembre (écartant les avions déjà vus >= 2 fois)
  const candidates = [];
  let priorChecks = 0;

  for (const entry of byIcao.values()) {
    // 1 seul départ depuis un site Airbus entre le 01/12 et J-1
    if (entry.departuresCountInDec > 1) continue;

    const meta = await getAircraftMeta(entry.icao24, metaCache);
    if (isAirbusOwnedOrTest(entry.firstDeparture.callsign, meta)) continue;
    if (!isPossibleNewAirbusModel(meta)) continue;

    const confirmedInFeed = meta.registration ? confirmedRegs.has(normAlnum(meta.registration)) : false;

    candidates.push({
      icao24: entry.icao24,
      site: entry.firstDeparture.site,
      departureAirport: entry.firstDeparture.departureAirport,
      arrivalAirport: entry.firstDeparture.arrivalAirport,
      departedAt: entry.firstDeparture.departedAt,
      firstSeenUnix: entry.firstDeparture.firstSeenUnix,
      callsign: entry.firstDeparture.callsign,
      registration: meta.registration || "",
      type: meta.type || meta.typeCode || "",
      owner: meta.owner || "",
      indexedInHexdb: meta.indexed,
      confirmedInFeed,
      prior48hFlights: null,
    });
  }

  // Priorise les avions confirmés ou non encore indexés dans hexdb pour le test optionnel -48 h
  candidates.sort((a, b) => {
    if (a.indexedInHexdb !== b.indexedInHexdb) return a.indexedInHexdb ? 1 : -1;
    return b.departedAt.localeCompare(a.departedAt);
  });

  // Étape 3 (optionnelle) : vérifie les 47 h précédant le départ (respecte la limite max de 2 jours d'OpenSky)
  const filtered = [];
  for (const cand of candidates) {
    if (
      !stoppedOn429 &&
      !cand.confirmedInFeed &&
      priorChecks < MAX_PRIOR_48H_CHECKS &&
      (remainingCredits === null || remainingCredits > 150)
    ) {
      const end = cand.firstSeenUnix - 600;
      const begin = end - 47 * 3600;
      const url = `${AIRCRAFT_FLIGHTS_URL}?icao24=${cand.icao24}&begin=${begin}&end=${end}`;
      priorChecks += 1;

      const res = await openskyGet(url, tokenMgr);
      const rem = res.headers.get("x-rate-limit-remaining");
      if (rem !== null && !Number.isNaN(Number(rem))) remainingCredits = Number(rem);

      if (res.status === 429) {
        console.warn("429 atteint pendant les vérifications -48 h — arrêt des checks optionnels.");
        stoppedOn429 = true;
      } else if (res.status === 404) {
        cand.prior48hFlights = 0;
      } else if (res.ok) {
        const prev = await res.json();
        cand.prior48hFlights = Array.isArray(prev) ? prev.length : 0;
        if (cand.prior48hFlights > 0) continue; // Déjà en vol dans les 48 h précédentes -> écarté
      } else {
        console.warn(`Check -48 h HTTP ${res.status} pour ${cand.icao24}`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    filtered.push(cand);
  }

  const output = {
    generatedAt: new Date().toISOString(),
    periodUtc: { from: dates[0], to: dates[dates.length - 1] },
    stats: {
      departureCalls: totalCalls,
      totalDeparturesSeen: totalDepartures,
      uniqueIcao24Seen: byIcao.size,
      singleDepartureAirbusCandidates: filtered.length,
      nonIndexedCount: filtered.filter((c) => !c.indexedInHexdb).length,
      confirmedMatches: filtered.filter((c) => c.confirmedInFeed).length,
      prior48hChecksUsed: priorChecks,
      remainingCreditsReported: remainingCredits,
    },
    candidates: filtered,
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2), "utf8");
  console.log(
    `Terminé : ${filtered.length} candidats (1 seul départ en déc., dont ${output.stats.nonIndexedCount} non indexés dans hexdb et ${output.stats.confirmedMatches} déjà confirmés). Crédits restants : ${remainingCredits ?? "n/d"}.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
