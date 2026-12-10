// GET /api/route?o=MAN&d=BCN&from=2027-01-01&to=2027-02-15
// Cheapest fare for every day on one route, both directions (o→d and d→o),
// from Ryanair's per-day fare calendar. Cached at the edge for an hour.

const ORIGINS = new Set(["MAN","LBA","LPL","NCL","MME","HUY","BHX","EMA","STN","LTN","LGW","SEN","BRS","EXT","NQY","BOH"]);
const API = "https://services-api.ryanair.com/farfnd/v4/oneWayFares";
const CACHE_SECONDS = 3600;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", ...extra },
  });
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const addDays = (d, n) => {
  const x = new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

function months(from, to) {
  const out = [];
  let y = +from.slice(0, 4), m = +from.slice(5, 7);
  const ey = +to.slice(0, 4), em = +to.slice(5, 7);
  while ((y < ey || (y === ey && m <= em)) && out.length < 6) {
    out.push(`${y}-${String(m).padStart(2, "0")}-01`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

async function calendar(a, b, monthList, from, to) {
  const all = await Promise.all(
    monthList.map(async (mo) => {
      try {
        const r = await fetch(`${API}/${a}/${b}/cheapestPerDay?outboundMonthOfDate=${mo}&currency=GBP`, {
          headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (FlyoutEngland fare finder)" },
          cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
        });
        if (!r.ok) return [];
        const j = await r.json();
        return (j.outbound && j.outbound.fares) || [];
      } catch (e) {
        return [];
      }
    })
  );
  return all
    .flat()
    .filter((f) => f && !f.soldOut && !f.unavailable && f.price && f.price.value && f.day >= from && f.day <= to)
    .map((f) => ({ day: f.day, dep: f.departureDate, arr: f.arrivalDate, price: Number(f.price.value) }));
}

export async function onRequestGet({ request, waitUntil }) {
  const url = new URL(request.url);
  const o = (url.searchParams.get("o") || "").toUpperCase();
  const d = (url.searchParams.get("d") || "").toUpperCase();
  if (!ORIGINS.has(o) || !/^[A-Z]{3}$/.test(d)) return json({ error: "Bad route", out: [], back: [] }, 400);

  const today = new Date().toISOString().slice(0, 10);
  let from = isDate(url.searchParams.get("from")) ? url.searchParams.get("from") : today;
  if (from < today) from = today;
  let to = isDate(url.searchParams.get("to")) ? url.searchParams.get("to") : addDays(from, 60);
  if (to < from) to = from;
  if (to > addDays(from, 150)) to = addDays(from, 150);

  const key = new Request(`${url.origin}/api/route?o=${o}&d=${d}&from=${from}&to=${to}`, { method: "GET" });
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit;

  const ml = months(from, to);
  const [out, back] = await Promise.all([calendar(o, d, ml, from, to), calendar(d, o, ml, from, to)]);
  const res = json({ o, d, from, to, out, back, fetchedAt: Date.now() }, 200, { "cache-control": `public, max-age=${CACHE_SECONDS}` });
  waitUntil(cache.put(key, res.clone()));
  return res;
}
