// GET /api/daytrips?origin=MAN&from=2027-01-10&to=2027-02-10&days=0,6
// Same-day returns: for each chosen date, asks Ryanair's round-trip fare finder for
// trips with 0 nights, a morning flight out and an afternoon/evening flight back.
// Keeps only trips with at least 4 hours on the ground. Cached for an hour.

const ORIGINS = new Set(["MAN","LBA","LPL","NCL","MME","HUY","BHX","EMA","STN","LTN","LGW","SEN","BRS","EXT","NQY","BOH"]);
const API = "https://services-api.ryanair.com/farfnd/v4/roundTripFares";
const CACHE_SECONDS = 3600;
const MAX_DATES = 40;
const MIN_GROUND_MINS = 240;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", ...extra },
  });
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const isTime = (s) => /^\d{2}:\d{2}$/.test(s || "");
const addDays = (d, n) => {
  const x = new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const weekday = (d) => new Date(d + "T12:00:00Z").getUTCDay();
const mins = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16);
const money = (p) => (p && typeof p === "object" ? Number(p.value) : Number(p)) || null;

function leg(l) {
  if (!l) return null;
  const a = l.arrivalAirport || {};
  const d = l.departureAirport || {};
  return {
    from: d.iataCode, to: a.iataCode,
    city: (a.city && a.city.name) || a.name, country: a.countryName,
    cc: ((a.city && a.city.countryCode) || "").toLowerCase(),
    day: (l.departureDate || "").slice(0, 10), dep: l.departureDate, arr: l.arrivalDate,
    price: money(l.price), flight: l.flightNumber || null,
  };
}

async function oneDate(origin, day, t) {
  const q = new URLSearchParams({
    departureAirportIataCode: origin,
    outboundDepartureDateFrom: day, outboundDepartureDateTo: day,
    inboundDepartureDateFrom: day, inboundDepartureDateTo: day,
    durationFrom: "0", durationTo: "0",
    outboundDepartureTimeFrom: t.outFrom, outboundDepartureTimeTo: t.outTo,
    inboundDepartureTimeFrom: t.backFrom, inboundDepartureTimeTo: t.backTo,
    market: "en-gb", language: "en", currency: "GBP", adultPaxCount: "1",
  });
  try {
    const r = await fetch(`${API}?${q}`, {
      headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (FlyoutEngland fare finder)" },
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
    });
    if (!r.ok) return { ok: false, trips: [] };
    const j = await r.json();
    const trips = (j.fares || [])
      .map((f) => {
        const out = leg(f.outbound), back = leg(f.inbound);
        if (!out || !back || !out.price || !back.price) return null;
        if (out.day !== day || back.day !== day || out.arr.slice(0, 10) !== day) return null;
        if (mins(back.dep) - mins(out.arr) < MIN_GROUND_MINS) return null;
        const price = money(f.summary && f.summary.price) || Math.round((out.price + back.price) * 100) / 100;
        return { origin, dest: out.to, city: out.city, country: out.country, cc: out.cc, out, back, nights: 0, price };
      })
      .filter(Boolean);
    return { ok: true, trips };
  } catch (e) {
    return { ok: false, trips: [] };
  }
}

export async function onRequestGet({ request, waitUntil }) {
  const url = new URL(request.url);
  const p = url.searchParams;
  const origin = (p.get("origin") || "").toUpperCase();
  if (!ORIGINS.has(origin)) return json({ error: "Unknown airport", trips: [] }, 400);

  const today = new Date().toISOString().slice(0, 10);
  let from = isDate(p.get("from")) ? p.get("from") : addDays(today, 1);
  if (from < today) from = today;
  let to = isDate(p.get("to")) ? p.get("to") : addDays(from, 30);
  if (to < from) to = from;
  if (to > addDays(from, 120)) to = addDays(from, 120);
  const days = (p.get("days") || "0,1,2,3,4,5,6").split(",").map(Number).filter((n) => n >= 0 && n <= 6);
  const t = {
    outFrom: isTime(p.get("outFrom")) ? p.get("outFrom") : "04:00",
    outTo: isTime(p.get("outTo")) ? p.get("outTo") : "12:00",
    backFrom: isTime(p.get("backFrom")) ? p.get("backFrom") : "13:00",
    backTo: isTime(p.get("backTo")) ? p.get("backTo") : "23:59",
  };

  const dates = [];
  for (let d = from; d <= to && dates.length < MAX_DATES; d = addDays(d, 1)) if (days.includes(weekday(d))) dates.push(d);

  const key = new Request(`${url.origin}/api/daytrips?o=${origin}&d=${dates.join(",")}&t=${Object.values(t).join(",")}`, { method: "GET" });
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit;

  const results = await Promise.all(dates.map((d) => oneDate(origin, d, t)));
  const trips = results.flatMap((r) => r.trips);
  const failed = results.filter((r) => !r.ok).length;
  const res = json(
    { origin, from, to, datesChecked: dates.length, datesFailed: failed, truncated: dates.length >= MAX_DATES, trips, fetchedAt: Date.now() },
    200,
    { "cache-control": `public, max-age=${CACHE_SECONDS}` }
  );
  if (!failed) waitUntil(cache.put(key, res.clone()));
  return res;
}
