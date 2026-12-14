import fs from "node:fs";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";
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
      aircraftByIcao: {},
      transitions: [],
      latestActiveSnapshots: [],
    };
  }
  return JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf8"));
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

    if (!res.ok) {
      console.warn(`OAuth2 OpenSky indisponible (${res.status}), passage en mode sans jeton.`);
      return null;
    }

    const data = await res.json();
    return data.access_token || null;
  } catch (err) {
    console.warn(`Erreur OAuth2 (${err.message}), passage en mode sans jeton.`);
    return null;
  }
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

      const callsign = String(s[1] || "").trim();
      const lon = s[5];
      const lat = s[6];
      const onGround = Boolean(s[7]);
      const geoAltitude = s[13];
      const isAirborne = !onGround && typeof geoAltitude === "number" && geoAltitude > 100;

      if (!store.aircraftByIcao[icao24]) {
        store.aircraftByIcao[icao24] = {
          icao24,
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

        if (callsign && rec.lastCallsign && callsign !== rec.lastCallsign) {
          store.transitions.push({
            detectedAt: nowIso,
            icao24,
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
  console.log(`Scan terminé : ${activeSnapshots.length} appareils actifs détectés, quota ${store.quota.usedToday}/${DAILY_REQUEST_LIMIT}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
