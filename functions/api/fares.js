// Cloudflare Pages Function: GET /api/fares
// Proxies Ryanair's public fare-finder feed for one English airport, normalises it,
// and caches each answer at the edge for 30 minutes so the free plan goes a long way.
//
// Query: origin=MAN  type=oneway|return  from=YYYY-MM-DD  to=YYYY-MM-DD
//        durFrom=2  durTo=5   (return only, nights)

const ALLOWED = new Set([
  "MAN", "LBA", "LPL", "NCL", "MME", "HUY",   // North of England
  "BHX", "EMA",                               // Midlands
  "STN", "LTN", "LGW", "SEN",                 // London & South East
  "BRS", "EXT", "NQY", "BOH",                 // South West & South
]);

const API = "https://services-api.ryanair.com/farfnd/v4";
const CACHE_SECONDS = 1800;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      ...extra,
    },
  });

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const addDays = (d, n) => {
  const x = new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const clampInt = (v, lo, hi, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const money = (p) => (p && typeof p === "object" ? Number(p.value) : Number(p)) || null;

function leg(l) {
  if (!l) return null;
  const a = l.arrivalAirport || {};
  const d = l.departureAirport || {};
  return {
    from: d.iataCode,
    to: a.iataCode,
    city: (a.city && a.city.name) || a.name,
    country: a.countryName,
    cc: ((a.city && a.city.countryCode) || "").toLowerCase(),
    dep: l.departureDate,
    arr: l.arrivalDate,
    price: money(l.price),
    prev: money(l.previousPrice),
    flight: l.flightNumber || null,
  };
}

export async function onRequestGet({ request, waitUntil }) {
  const url = new URL(request.url);
  const origin = (url.searchParams.get("origin") || "").toUpperCase();
  if (!ALLOWED.has(origin)) return json({ error: "Unknown airport", fares: [] }, 400);

  const type = url.searchParams.get("type") === "return" ? "return" : "oneway";
  const today = new Date().toISOString().slice(0, 10);
  let from = isDate(url.searchParams.get("from")) ? url.searchParams.get("from") : addDays(today, 1);
  if (from < today) from = today;
  let to = isDate(url.searchParams.get("to")) ? url.searchParams.get("to") : addDays(from, 60);
  if (to < from) to = addDays(from, 30);
  if (to > addDays(from, 180)) to = addDays(from, 180);
  const durFrom = clampInt(url.searchParams.get("durFrom"), 1, 21, 2);
  const durTo = Math.max(durFrom, clampInt(url.searchParams.get("durTo"), 1, 28, 5));

  // Stable cache key built only from the cleaned parameters.
  const key = new URL(url.origin + "/api/fares");
  Object.entries({ origin, type, from, to, durFrom, durTo }).forEach(([k, v]) => key.searchParams.set(k, v));
  const cacheKey = new Request(key.toString(), { method: "GET" });
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const q = new URLSearchParams({
    departureAirportIataCode: origin,
    outboundDepartureDateFrom: from,
    outboundDepartureDateTo: to,
    outboundDepartureTimeFrom: "00:00",
    outboundDepartureTimeTo: "23:59",
    language: "en",
    market: "en-gb",
    currency: "GBP",
    adultPaxCount: "1",
  });
  if (type === "return") {
    q.set("inboundDepartureDateFrom", from);
    q.set("inboundDepartureDateTo", addDays(to, durTo));
    q.set("inboundDepartureTimeFrom", "00:00");
    q.set("inboundDepartureTimeTo", "23:59");
    q.set("durationFrom", String(durFrom));
    q.set("durationTo", String(durTo));
  }
  const endpoint = `${API}/${type === "return" ? "roundTripFares" : "oneWayFares"}?${q}`;

  let data;
  try {
    const r = await fetch(endpoint, {
      headers: {
        accept: "application/json",
        "user-agent": "Mozilla/5.0 (FlyoutEngland fare finder)",
      },
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
    });
    if (!r.ok) return json({ error: `Upstream ${r.status}`, fares: [] }, 502);
    data = await r.json();
  } catch (e) {
    return json({ error: "Upstream unreachable", fares: [] }, 502);
  }

  const fares = (data.fares || [])
    .map((f) => {
      const out = leg(f.outbound);
      const back = leg(f.inbound);
      if (!out || !out.price) return null;
      const total = money(f.summary && f.summary.price) || out.price + ((back && back.price) || 0);
      const prevTotal =
        out.prev || (back && back.prev) ? (out.prev || out.price) + (back ? back.prev || back.price : 0) : null;
      return { origin, dest: out.to, city: out.city, country: out.country, cc: out.cc, out, back, price: total, prev: prevTotal };
    })
    .filter(Boolean);

  const res = json(
    { origin, type, from, to, durFrom, durTo, fetchedAt: Date.now(), fares },
    200,
    { "cache-control": `public, max-age=${CACHE_SECONDS}` }
  );
  waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
