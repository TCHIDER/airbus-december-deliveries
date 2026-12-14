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

function createEmptyStore() {
  return {
    updatedAt: null,
    counter: {},
    decemberDeliveriesByMsn: {},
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
    return parsed;
  } catch (err) {
    console.warn("Fichier JSON existant illisible, réinitialisation :", err.message);
    return createEmptyStore();
  }
}

function parseDeliveryPost(text, createdAt, uri, actor) {
  const raw = String(text || "");

  // Détecte les annonces de livraison confirmées
  const isDelivery = /(?:^|\s|#|\[)(?:delivery|delivered)(?:\s*flight|\s*:|\s*\]|\b)/i.test(raw);
  // Exclut les vols d'essais purs (First Flight, Test Flight, CAF, RTO)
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

        // Déduplication : évite de compter deux fois un avion déjà importé (via REG-xxx ou MSN-xxx)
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

  // Règle commune (TLS, TIA, MOB et base HAM/MIR) : AIB..., F-Wxxx (FW...), ou numéro MSN
  const baseCallsignMatch =
    Boolean(cs) &&
    (cs.startsWith("AIB") ||
      cs.startsWith("FW") ||
      (cleanMsn && cs.startsWith(cleanMsn)) ||
      /^\d{4,5}[A-Z0-9]*$/.test(cs));

  // HAM (XFW) : accepte également D-Axxx (DA...)
  if (zoneCode === "HAM") {
    const dAMatch = cs.startsWith("DA") || reg.startsWith("DA");
    return baseCallsignMatch || dAMatch;
  }

  // MIR (YMX) : accepte également C-Fxxx (CF...) + callsign ABK + appareil A220 (BCS3)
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

  // Repli si hexdb n'a pas encore enregistré le propriétaire de l'appareil neuf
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

  // 1. Synchronisation des livraisons confirmées et mise à jour du compteur 709 -> 870
  await syncDecemberDeliveries(store);
  computeCounter(store, nowIso);

  // 2. Scan radar OpenSky sur les 5 zones Airbus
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
