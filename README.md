# Flyout England

Cheapest flights out of England, grouped by region and airport:

- **North of England**: Manchester, Leeds Bradford, Liverpool, Newcastle, Teesside, Humberside
- **Midlands**: Birmingham, East Midlands
- **London & South East**: Stansted, Luton, Gatwick, Southend
- **South West**: Bristol, Exeter, Newquay, Bournemouth

## What's in it

```
public/index.html        the whole site (no build step)
functions/api/fares.js   Cloudflare Pages Function: fetches live fares, caches them for 30 minutes
```

The site calls `/api/fares?origin=MAN&type=oneway&from=…&to=…`. The function fetches Ryanair's public fare-finder feed, cleans it up, and caches it at the edge. If the API can't be reached (for example, when you open the HTML file on its own), the site shows clearly labelled sample fares.

## Deploy free on Cloudflare Pages (auto-deploys on every push)

1. Push this folder to a GitHub repo, e.g. `zarshadshah/flyout-england`.
2. Go to Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**, then pick the repo.
3. Build settings:
   - Framework preset: **None**
   - Build command: *(leave empty)*
   - Build output directory: `public`
4. Click **Deploy**. Cloudflare picks up the `functions/` folder automatically.
5. Every `git push` to `main` redeploys the site.

Free plan: unlimited static requests and 100,000 function calls a day. The 30-minute cache means one visitor loading all 16 airports costs at most 16 calls, and repeat visitors usually cost none.

Local test: `npx wrangler pages dev public` (serves the site and the function at http://localhost:8788).

## Notes

- Ryanair's fare-finder endpoint is unofficial and undocumented. It can change or rate-limit without notice. If live fares stop loading, check the function logs in Cloudflare first.
- The one-way feed returns the cheapest fare to each destination in your date window. The return feed returns the cheapest round trip within your nights range.
- Fares for easyJet, Jet2, Wizz Air, TUI and others come from the Google Flights and Skyscanner links on each card and airport heading. No free public API covers them.
- Bank holidays (England and Wales, Dec 2026 – Dec 2028) are hard-coded in `BANK` in `index.html`. Extend the list each year.
- To add an airport, add it to `AIRPORTS` in `index.html` and to `ALLOWED` in `functions/api/fares.js`.
