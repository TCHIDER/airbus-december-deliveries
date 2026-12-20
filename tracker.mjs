const actor = "did:plc:hunvjqxtdm4w2vhitn6uzhpx"; // airbustracker.bsky.social
const sites = new Map(Object.entries({
  TLS: "TLS", XFW: "XFW", TSN: "TSN", MIR: "YMX", YMX: "YMX", MOB: "BFM", BFM: "BFM"
}));
const registration = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const family = type => type?.match(/^A(?:319|320|321)/) ? "A320" : type?.slice(0, 4);

export function delivery(item) {
  const post = item.post;
  if (item.reason || post?.author?.did !== actor || post.record?.reply) return;
  const { text, createdAt } = post.record;
  const time = Date.parse(createdAt);
  if (!(time >= Date.UTC(2026, 11) && time < Date.UTC(2027, 0))) return;
  const match = text?.trim().match(/^(A(?:220|319|320|321|330|350)[\w\/-]*),\s*(.+?)\s*\(MSN\s+(\d+)\)\s*\|\s*Delivered\s+([A-Z]{3}(?:\s*[-–→]\s*[A-Z]{3})+)(?=\s|$)/);
  if (!match) return;
  const [, type, details, msn, path] = match;
  const parts = details.split(/,\s*/);
  const registrations = parts.pop().trim();
  const airline = parts.shift();
  const stops = path.split(/\s*[-–→]\s*/);
  const site = sites.get(stops[0]);
  if (!site || !airline || !/^[A-Z0-9-]{4,10}$/.test(registrations)
      || sites.has(stops.at(-1))) return;
  stops[0] = site;
  const route = stops.join(" → ");
  return {
    key: family(type) + "-" + msn, msn, type, registrations, airline, route, site,
    deliveredAt: new Date(time).toISOString(), dateSource: "publication",
    summary: airline + " · " + registrations + " · " + route,
    postUrl: "https://bsky.app/profile/" + actor + "/post/" + encodeURIComponent(post.uri.split("/").pop())
  };
}

export async function sync(state, request = fetch, now = new Date()) {
  const rows = state.decemberDeliveriesByMsn;
  const before = Object.keys(rows).length;
  const url = new URL("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed");
  url.searchParams.set("actor", actor);
  url.searchParams.set("limit", "100");
  let pages = 0;
  while (true) {
    if (++pages > 40) throw Error("Pagination incomplète du flux Airbus");
    const res = await request(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw Error("Airbus Tracker HTTP " + res.status);
    const { feed, cursor } = await res.json();
    if (!Array.isArray(feed) || !feed.length) throw Error("Flux Airbus vide ou invalide");
    for (const item of feed) {
      const row = delivery(item);
      if (!row) continue;
      const existing = Object.entries(rows).find(([, d]) =>
        registration(d.registrations) === registration(row.registrations) ||
        (family(d.type) === family(row.type) && String(d.msn) === row.msn));
      if (!existing) rows[row.key] = row;
      else if (!existing[1].postUrl) {
        const [key, old] = existing;
        rows[key] = { ...old, ...row, key, deliveredAt: old.deliveredAt || row.deliveredAt,
          dateSource: old.deliveredAt ? "historique" : "publication" };
      }
    }
    if (!cursor || feed.some(i => !i.reason && Date.parse(i.post.record.createdAt) < Date.UTC(2026, 11))) break;
    url.searchParams.set("cursor", cursor);
  }
  const c = state.counter;
  const count = Object.keys(rows).length;
  const base = c.baselineBeforeDec ?? 709;
  const target = c.annualTarget ?? 870;
  const day = Math.max(1, Math.min(31, 1 + Math.floor((now - Date.UTC(2026, 11)) / 86400000)));
  const remaining = Math.max(0, target - base - count);
  Object.assign(c, {
    baselineBeforeDec: base, annualTarget: target, decemberTarget: target - base,
    decemberDelivered: count, ytdDelivered: base + count, remainingToTarget: remaining,
    annualProgressPct: +((base + count) * 100 / target).toFixed(1),
    decProgressPct: +(count * 100 / (target - base)).toFixed(1),
    dayOfMonth: day, remainingDaysInDec: 32 - day,
    actualDailyPace: +(count / day).toFixed(2), requiredDailyPace: +(remaining / (32 - day)).toFixed(2)
  });
  state.stats.tracker = { pages, added: count - before, checkedAt: now.toISOString() };
}
