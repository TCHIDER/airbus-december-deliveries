import fs from "node:fs";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";
const HEXDB_URL = "https://hexdb.io/api/v1/aircraft";
const OUTPUT_FILE = "deliveries-december.json";

const DAILY_REQUEST_LIMIT = 4000;
const DAILY_SAFE_CAP = 3950;

const ZONES = [
  { code: "TLS", label: "Toulouse", lamin: 43.45, lomin: 1.15, lamax: 43.80, lomax: 1.60 },
  { code: "HAM", label: "Hambourg (XFW/HAM)", lamin: 53.40, lomin: 9.65, lamax: 53.75, lomax: 10.15 },
  { code: "MIR", label: "Mirabel (YMX)", lamin: 45.55, lomin: -74.20, lamax: 45.85, lomax: -73.85 },
  { code: "TIA", label: "Tianjin (TSN)", lamin: 38.95, lomin: 117.15, lamax: 39.30, lomax: 117.60 },
  { code: "MOB", label: "Mobile (BFM)", lamin: 30.50, lomin: -88.25, lamax: 30.80, lomax: -87.90 },
];

function loadStore() {
  if (!fs.existsSync(OUTPUT_FILE)) {
    return {
      updatedAt: null,
      quota: { day: new Date().toISOString().slice(0, 10), usedToday: 0, dailyLimit: DAILY_REQUEST_LIMIT, safeCap: DAILY_SAFE_CAP },
      icaoMetaCache: {},
      aircraftByIcao: {},
      transitions: [],
      latestActiveSnapshots: [],
    };
  }
  const parsed = JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf8"));
  if (!parsed.icaoMetaCache) parsed.icaoMetaCache = {};
  return parsed;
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

  // Règle commune : AIB..., F-Wxxx (FW...), ou numéro MSN
  const baseCallsignMatch =
    Boolean(cs) &&
    (cs.startsWith("AIB") ||
      cs.startsWith("FW") ||
      (cleanMsn && cs.startsWith(cleanMsn)) ||
      /^\d{4,5}[A-Z0-9]*$/.test(cs));

  // Règle spécifique HAM (XFW) : D-Axxx (DA...) en plus de la règle commune
  if (zoneCode === "HAM") {
    const dAMatch = cs.startsWith("DA") || reg.startsWith("DA");
    return baseCallsignMatch || dAMatch;
  }

  // Règle spécifique MIR (YMX) : C-Fxxx (CF...) + callsign ABK + appareil A220 (BCS3), en plus de la règle commune
  if (zoneCode === "MIR") {
    const mirSpecificMatch =
      (reg.startsWith("CF") || cs.startsWith("CF")) &&
      cs.startsWith("ABK") &&
      isA220Bcs3(meta);
    return baseCallsignMatch || mirSpecificMatch;
  }

  // TLS, TIA, MOB : logique commune
  return baseCallsignMatch;
}

function isAirbusOwner(zoneCode, callsign, meta) {
  const owner = String(meta?.owner || "").toUpperCase();
  const reg = normAlnum(meta?.registration);
  const cs = normAlnum(callsign);

  if (owner) return owner.includes("AIRBUS");

  // Repli si la base hexdb n'a pas encore enregistré l'avion neuf :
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

  if (!store.quota || store.quota.day !== today) {
    store.quota = { day: today, usedToday: 0, dailyLimit: DAILY_REQUEST_LIMIT, safeCap: DAILY_SAFE_CAP };
  }

  const token = await getAccessToken();
  const nowIso = new Date().toISOString();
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
  console.log(`Scan Airbus terminé : ${activeSnapshots.length} appareils actifs, ${store.totalTrackedAircraft} suivis au total.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
