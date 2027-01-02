# Hooch Watch

Phone-friendly pages for planning trout trips on Southeast tailwaters.

- **Chattahoochee** (site root): Buford Dam down to Paces Mill. Release timing at each ramp, a launch score for
  your whole trip (motor up and float back, or drift to the next ramp), live USGS turbidity, E. coli estimate and
  water temperature, a drift calculator and a 30-day log.
- **South Holston, Watauga, Toccoa, Tuckasegee** (`/<slug>/`): the lighter river page. Dam release schedule,
  when release water reaches each access point and when it drops back, USGS gauges where they exist, and a score
  for wading or fishing from a boat.

Live at https://hoochwatch.com. Every link and data fetch is relative, so the site works on any domain or folder.

## Layout

- `index.html` is the Chattahoochee page. It loads `rivers/chattahoochee.json`, then `js/core.js`,
  `js/engine-full.js` and `js/ui-full.js`.
- `<slug>/index.html` are generated from `templates/river.html` by `scripts/build_pages.py`, which also writes the
  small river menu on every page. They load `rivers/<slug>.json`, then `js/core.js`, `js/sources.js`,
  `js/engine-lite.js` and `js/ui-lite.js`. To add a river: write `rivers/<slug>.json`, add it to
  `rivers/index.json`, run `python3 -I scripts/build_pages.py`.
- Scrapers (standard library only), run hourly by `.github/workflows/schedule.yml`:
  - `scripts/scrape_schedule.py`: Buford Dam (USACE Mobile District) into `data/schedule.json`. Reads the old
    web page (retired after 31 Jan 2027) and the JSON feed behind its replacement, and logs any hour where they differ.
  - `scripts/scrape_morganfalls.py`: Morgan Falls (Georgia Power) into `data/morganfalls.json`.
  - `scripts/scrape_tva.py`: every TVA dam named in `rivers/*.json` into `data/dams/tva-<id>.json`.
  - `scripts/scrape_duke.py`: every Duke dam named in `rivers/*.json` into `data/dams/duke-<id>.json`.
  - `data/status.json`: last success and last error per TVA/Duke dam. A failed fetch never overwrites good data.

## Tests

- `python3 -I tests/test_scrapers.py`: scraper parsers against saved real payloads in `tests/fixtures/`.
- `python3 -I tests/golden_chatt.py`: renders the Chattahoochee page in headless Chrome with a frozen clock and
  saved inputs and compares it with `tests/golden/chatt/` (`--record` to accept a deliberate change).
- `python3 -I tests/check_lite.py`: renders each river page with frozen inputs: fresh, stale and missing schedule
  files, a viewer in another time zone, and arrival times against the operators' own figures.

Data: USGS gauges, the USACE Mobile District hydropower schedule, Georgia Power, TVA and Duke Energy. Operators can
change releases without notice. Check before you go.

## Saved copies (`worker/`)
A Cloudflare Worker pulls gauge readings every 10 minutes and the forecast hourly, and starts the schedule job on GitHub
every 30 minutes. Pages read those copies (`FEED_BASE` in `js/core.js`) and ask USGS or the Weather Service directly only
when a copy is missing or too old. Deploy: `cd worker && npx wrangler deploy`. Secret: `GITHUB_TOKEN` (fine-grained, this
repo only, Actions read and write).
