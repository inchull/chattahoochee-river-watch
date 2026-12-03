# Hooch Watch expansion plan: from one river to Southeast tailwaters

Researched 2026-12-03. This plan is for a build agent. Nothing in the repo was changed to produce it.

**How to read the evidence labels**

- **VERIFIED** — I fetched the source myself on 2026-12-03 (curl, browser, or API) and saw the data.
- **AGENT-FETCHED** — a research subagent opened the page and read it. Not re-checked by me.
- **SNIPPET** — seen only in a search-result excerpt. Treat as unverified.
- **UNVERIFIED** — not confirmed anywhere. Do not ship as fact.
- All access-point coordinates come from third-party directories (mostly howsyourriver.com, thepaddlinghub.com) or are estimates. **Every coordinate must be spot-checked on a map before it ships.**

---

## 1. Summary

### 1.1 The three findings that shape everything

1. **Three scrapers cover every river worth doing.** TVA (one JSON API, 40+ dams including the Corps' Cumberland dams), Duke Energy (one JSON API), and SWPA (one fixed-width text page for all Arkansas dams). A fourth source, the Corps' CWMS Data API, needs no scraper at all: it sends CORS headers, so the browser can call it directly.
2. **No other river has the Chattahoochee's gauge chain.** The Hooch model is fitted to five USGS stage gauges, three turbidity sensors and six rain gauges. South Holston and the Clinch have **zero** live USGS gauges on the trout water. Most others have one. The existing engine cannot be copied; new rivers need a simpler "lite" engine driven by the schedule, the dam's own observed discharge, and a per-access arrival-time table.
3. **Nobody combines schedule + per-access arrival time.** Competitors show the raw schedule (TVA app, tailwateralerts.com daily email, SWPA pages, Duke's site) or USGS flow (howsyourriver.com, the "Current" app). The gap is the thing Hooch Watch already does: "when does the water reach my ramp, and when can I wade again."

### 1.2 All rivers researched

Scores are 1–5. Data quality = how well a conditions page can be built from machine-readable sources. Audience = angler traffic and reputation.

| # | River (dam) | Operator | Schedule source | Machine-readable | Live USGS gauges on trout water | Data | Audience | Recommended order |
|---|---|---|---|---|---|---|---|---|
| 1 | **South Holston** (South Holston Dam, TN) | TVA | TVA RestApi `SHDT1` | Yes, JSON | None | 3 | 5 | v1 — first |
| 2 | **Watauga** (Wilbur Dam, TN) | TVA | TVA RestApi `WL` | Yes, JSON | 1 (flow, stage) | 4 | 4 | v1 |
| 3 | **Toccoa** (Blue Ridge Dam, GA) | TVA | TVA RestApi `BRDG1` | Yes, JSON | 1 at the bottom end (flow, stage, temp) | 3 | 4 | v1 |
| 4 | **Tuckasegee** (Glenville / Cedar Cliff, NC) | Duke Energy | Duke hydro API | Yes, JSON | 3 (one with turbidity + temp) | 5 | 3 | v1 or v1.1 |
| 5 | **White** (Bull Shoals, AR) | USACE Little Rock / SWPA | SWPA daily page + CWMS API | Yes, text + JSON | 5 (temp/DO near dam; flow at mile 44 and 62) | 4 | 5 | v2 — first |
| 6 | **Norfork** (Norfork Dam, AR) | USACE / SWPA | Same as White | Yes | 1 (temp, DO) + CWMS tailwater flow/temp | 4 | 4 | v2, with White |
| 7 | **Clinch** (Norris Dam, TN) | TVA | TVA RestApi `NRST1` | Yes, JSON | None | 3 | 4 | v2 (config only) |
| 8 | **Caney Fork** (Center Hill, TN) | USACE Nashville | TVA RestApi `CEHT1` + CWMS 5-day forecast | Yes, JSON, CORS | 1 near the mouth | 5 | 4 | v2 |
| 9 | **Little Red** (Greers Ferry, AR) | USACE / SWPA | Same as White | Yes | 2 (temp/DO at dam; flow, temp at Dewey) | 4 | 4 | v2 |
| 10 | **Hiwassee** (Apalachia, TN) | TVA | TVA RestApi `HADT1` | Yes, JSON | 1 (temp only) | 3 | 3 | v3 |
| 11 | **Cumberland** (Wolf Creek, KY) | USACE Nashville | TVA RestApi `WLCK2` + CWMS forecast | Yes, JSON, CORS | 2 (stage/temp/DO near dam; flow at Burkesville) | 4 | 3 | v3 |
| 12 | **Nantahala** (NC) | Duke Energy | Duke hydro API | Yes, JSON | 1 (flow, stage) | 3 | 3 | v3 |
| 13 | Elk (Tims Ford, TN) | TVA | TVA RestApi `TMFT1` | Yes | None near the dam | 2 | 2 | Later |
| 14 | Holston (Cherokee, TN) | TVA | TVA RestApi `CRKT1` | Yes | None | 2 | 2 | Later (seasonal trout only) |
| 15 | Obey (Dale Hollow, TN) | USACE Nashville | TVA RestApi `DLHT1` + CWMS | Yes | None on the 7.5 mi reach | 3 | 1 | Later |
| 16 | Savannah (Hartwell, GA/SC) | USACE Savannah | Not pursued | — | None live (02187252 flow ended 1999) | 1 | 1 | Skip |

Mentioned but not researched (all SNIPPET): Smith River VA (Philpott), Jackson River VA (Gathright), Lower Saluda SC (Lake Murray), Catawba NC (Bridgewater — Duke, already in the Duke API payload), Nottely and Chatuge GA/NC (TVA, already in the TVA API).

### 1.3 Recommended v1

**South Holston, Watauga, Toccoa** (one TVA scraper serves all three) **plus Tuckasegee** (Duke scraper; Duke publishes the arrival-time table, so it is the cheapest river to model). White/Norfork leads v2 because it needs the third scraper and a 92-mile river needs extra UI thought.

---

## 2. Data sources (verified detail)

Every river section below refers back to these.

### 2.1 TVA RestApi — VERIFIED

Base: `https://www.tva.com/RestApi/`. A ServiceStack service behind the public lake-levels page (`https://www.tva.com/environment/lake-levels#SHDT1`).

| Endpoint | Returns |
|---|---|
| `locations` | All 43 dams: `LocationID`, `Name`, `River`, `Lat`, `Long`, `Ownership`, `RiverMile` |
| `generation-releases/{id}` | Schedule blocks: `Day`, `Time` (a range), `Generators` |
| `observed-data/{id}` | Last 8 hours: reservoir elevation, tailwater elevation, average hourly discharge (cfs) |
| `observed-data-48-hours/{id}` | Same, 48 hours |
| `predicted-data/{id}` | 3 days: average daily inflow, midnight elevation, average daily outflow |
| `lake-messages/{id}` | Free-text operator notice (sluicing, spilling) and a `DisplayGeneration` flag |

**Things the scraper must handle**

- **Send `Accept: application/json`.** Without it the same URL returns an HTML debug page with status 200.
- **The old endpoints lie.** `predicted-data/SHH.json` and similar old three-letter codes return `[]` with status 200. An empty array is not "no releases". Treat an empty array as a fetch failure.
- **No CORS header.** Must be scraped server-side.
- **The HTML page is behind a Cloudflare challenge** (403 to curl). The RestApi endpoints are not; a plain `urllib` request with a normal User-Agent worked. This could change. See risks in section 5.
- **Horizon is today + tomorrow only.** TVA says next-day schedules are "usually available by 6 p.m." and predicted levels update by 1 p.m. Eastern.
- **Monthly outage:** 6–8 p.m. ET on the third Tuesday.
- **`Generators` is a string:** `"0"`, `"1"`, or `"2 or more"`. It is a count, not megawatts or cfs.
- **`Time` is a text range with a zone suffix:** `"6 AM - 11 AM EST"`, `"Noon - 5 PM EST"`, `"9 PM - Midnight EST"`, `"Midnight - Midnight EST"` (a full day). Central-time dams say `CST`/`CDT`.
- **Numbers have thousands separators:** `"1,496"`.
- **Rate limits:** none observed across about 60 requests with a 1-second gap. Keep the gap.

Sample, South Holston, pulled 2026-12-03:

```json
[{"Day":"12/03/2026","Time":"1 AM - 6 AM EST","Generators":"0"},
 {"Day":"12/03/2026","Time":"6 AM - 11 AM EST","Generators":"1"},
 {"Day":"12/03/2026","Time":"11 AM - 5 PM EST","Generators":"0"},
 {"Day":"12/03/2026","Time":"5 PM - 9 PM EST","Generators":"1"},
 {"Day":"12/03/2026","Time":"9 PM - Midnight EST","Generators":"0"},
 {"Day":"12/04/2026","Time":"Midnight - 8 AM EST","Generators":"0"},
 {"Day":"12/04/2026","Time":"8 AM - 11 AM EST","Generators":"1"}, ...]
```

```json
{"Day":"12/03/2026","Time":"11 AM EST","ReservoirElevation":"1,709.32","TailwaterElevation":"1,487.69","AverageHourlyDischarge":"1,495"}
```

Location IDs for the rivers in this plan (all returned live data): `SHDT1` South Holston, `WL` Wilbur, `WTGT1` Watauga, `BRDG1` Blue Ridge, `NRST1` Norris, `HADT1` Apalachia, `HIWN7` Hiwassee, `CRKT1` Cherokee, `TMFT1` Tims Ford, `CEHT1` Center Hill, `WLCK2` Wolf Creek, `DLHT1` Dale Hollow.

### 2.2 Duke Energy hydro API — VERIFIED

- Public page: `https://lakes.duke-energy.com/index.html#/flowreleases/2` (redirects to `lakes.hydro-derived.duke-energy.app`).
- **Schedule:** `GET https://api.hydro-derived.duke-energy.app/rivers/active-run` — JSON, no auth, **no CORS header** (scrape server-side). The obvious-looking paths (`/flowreleases`, `/lakes`) return 403 "Missing Authentication Token"; only this path works.
- **Horizon:** today + 2 days.
- **Shape:** a list of `{riverId, riverName, Releases:[{StartDateTime, EndDateTime, Units, FlowArrivalRecessions}]}`. Relevant `riverName` values: `"West Fork"`, `"East Fork"`, `"Nantahala"` (all `riverId` 2).
- **Quirks:** dates are `"12/03/2026 05:00:00 AM"` local Eastern. A day with nothing scheduled is a row whose start and end are both the literal text `"12/05/26 No Flow Release"`. `Units` is usually empty for these rivers. `FlowArrivalRecessions` was empty in the payload for every river.
- **Arrival times:** the page `…/flowarrivals/2` shows per-location arrive/recede times for the Tuckasegee. I could not find the request that supplies them (the payload field is empty), so they appear to be computed in the page. The offsets are constant, so they are captured as a table in section 3.4 instead.
- Phone fallback: 1-800-829-5253.

Sample, pulled 2026-12-03:

```json
{"riverId":2,"riverName":"West Fork","Releases":[
 {"StartDateTime":"12/03/2026 05:00:00 AM","EndDateTime":"12/03/2026 10:00:00 AM","Units":"","FlowArrivalRecessions":[]}, ...]}
```

### 2.3 SWPA generation schedule — VERIFIED

- Index: `https://www.energy.gov/swpa/generation-schedules`. One page per weekday: `https://www.energy.gov/swpa/{mon|tue|wed|thu|fri|sat|sun}.htm`. (The older `swpa.gov/gen/thu.htm` no longer resolves.)
- **Format:** HTML wrapping a `<PRE>` fixed-width table. 24 rows (hour-ending, Central time), 18 project columns, megawatts. Columns used here: `BSD` Bull Shoals (13), `NFD` Norfork (14), `GFD` Greers Ferry (15).
- **Hour-ending:** the page states hour 1400 means 1:00–2:00 pm.
- **Horizon is effectively today only.** At 4:30 pm ET on Thursday Dec 3, `thu.htm` showed Dec 3, but `fri.htm` still showed **Nov 27** and `mon.htm` showed **Nov 23**. Each weekday page keeps last week's schedule until it is overwritten. **The scraper must read the date in the header line and discard any page whose date is not today or later.** When tomorrow's page is posted was not established (UNVERIFIED; likely late afternoon Central).
- CDN cache: `max-age=600`. No CORS needed (scraped).
- Full-power figures on the page: Bull Shoals 8 units, 391 MW, 26,400 cfs; Norfork 2 units, 92 MW, 7,200 cfs; Greers Ferry 2 units, 110 MW, 7,900 cfs.
- Phone fallback: 866-494-1993.

Sample row block (Bull Shoals is the 13th value): hours 6–8 on Dec 3 read `7, 100, 60` MW.

### 2.4 USACE CWMS Data API — VERIFIED

- `https://cwms-data.usace.army.mil/cwms-data/timeseries?office={SWL|LRN|SAS}&name={series}&begin=PT-48H&end=PT120H` with `Accept: application/json;version=2`.
- **Sends `Access-Control-Allow-Origin: *`.** The browser can call it directly, like USGS. No scraper, no staleness.
- Values are `[epoch_ms, value, quality]`.
- **The catalog's "latest-time" field is stale** (it said September 2026 for series that had data from an hour ago). Do not use the catalog to decide whether a series is live; fetch it.

Series confirmed live on 2026-12-03:

| Office | Series name | What it is |
|---|---|---|
| SWL | `Bull_Shoals_Dam-Tailwater.Flow.Inst.1Hour.0.CCP-Comp` | Bull Shoals total release, cfs, hourly |
| SWL | `Norfork_Dam-Tailwater.Flow.Inst.1Hour.0.CCP-Comp` | Norfork release |
| SWL | `Norfork_Dam-Tailwater.Temp-Water_Ave.Inst.1Hour.0.CCP-Comp` | Norfork tailwater temperature (°F) |
| SWL | `GreersFerry_Dam-Tailwater.Flow.Inst.1Hour.0.CCP-Comp` | Greers Ferry release |
| SWL | `Hwy_341.Flow.Inst.1Hour.0.CCP-Comp` | White River at Hwy 341 (Norfork area) |
| SWL | `Dewey.Flow.Inst.1Hour.0.CCP-Comp` | Little Red at Dewey |
| LRN | `CETT1-CENTER_HILL.Flow.Ave.1Hour.1Hour.man-rev` | Center Hill observed release |
| LRN | `RWNK2-WOLF_CREEK.Flow.Ave.1Hour.1Hour.man-rev` | Wolf Creek observed release |
| LRN | `DHTT1-DALE_HOLLOW.Flow.Ave.1Hour.1Hour.man-rev` | Dale Hollow observed release |
| LRN | `Center Hill Dam.Flow.Ave.1Hour.1Hour.celrn-cwms-forecast` | **5-day hourly forecast of total release, cfs** |
| LRN | `Center Hill Dam-Turbines.Flow.Ave.1Hour.1Hour.celrn-cwms-forecast` | Same, turbines only |

**The Nashville District forecast is the best schedule source found.** It ran to Dec 8 (five days out), in cfs, and its first two days matched the TVA generator schedule for Center Hill exactly (one unit ≈ 3,956 cfs; base 250 cfs). The equivalent series exist by name for Wolf Creek and Dale Hollow (`Wolf Creek Dam-Turbines.Flow.Ave.1Hour.1Hour.celrn-cwms-forecast`); fetching those two was not tested. Days 3–5 looked like a repeated pattern, so present them as "tentative".

The older Little Rock tabular page (`https://www.swl-wc.usace.army.mil/pages/data/tabular/htm/bulsdam.htm`) also works and shows hourly MW and cfs, but CWMS supersedes it.

### 2.5 USGS — VERIFIED

Same IV API the app already uses. Gauge inventory per river is in section 3. Checked two ways: a statewide active-site pull filtered by river name, and a bounding-box site-service query around each tailwater.

### 2.6 USACE Mobile District (existing) — VERIFIED

`https://spatialdata.usace.army.mil/hydropower/` lists only Mobile District plants: Allatoona, Buford, Carters, Jim Woodruff, Jones Bluff, Millers Ferry, Walter F. George, West Point. None of the new rivers. The existing scraper stays Chattahoochee-only.

---

## 3. Per-river research

Each section follows the eight items in the brief.

### 3.1 South Holston River, TN

1. **Dam and operator.** South Holston Dam, TVA. One generating unit. A labyrinth weir 1.3 mi below the dam holds a pool and aerates. (AGENT-FETCHED, TWRA management plan.)
2. **Schedule.** TVA RestApi `SHDT1` (section 2.1). VERIFIED with live data. Observed on Dec 3: about 1,490 cfs with the unit on, 10 cfs at the dam with it off.
3. **USGS gauges.** **None live** between the dam and Boone Lake (bounding-box query returned only Watauga-basin sites). The only measured data is TVA's hourly dam discharge and tailwater elevation. No temperature, no turbidity.
4. **Access points** (AGENT-FETCHED; coordinates from paddling directories):

   | Access | Type | Lat, lon | Distance |
   |---|---|---|---|
   | Osceola Island / weir (TVA) | Wade, trails, put-in | 36.5237, -82.1098 | 1.3 mi below dam |
   | Emmett Bridge | Ramp, wade | 36.5273, -82.1131 | — |
   | TVA walk-in access | Wade | 36.5107, -82.1147 | — |
   | Hickory Tree Bridge | Wade | UNVERIFIED | Top of upper closure reach |
   | Big Springs Rd | Ramp | 36.4975, -82.1616 | 6.6 float mi below weir |
   | Webb Rd / Weaver Pike Bridge | Wade, take-out | UNVERIFIED | 8.8 float mi below weir |
   | Rockhold | Wade | UNVERIFIED | — |
   | J. Forrest Thomas (TWRA) | Ramp | 36.4636, -82.2245 | ~12.8 mi below dam |
   | Bluff City Park | Ramp | 36.4762, -82.2641 | 16 float mi below weir |

   Trout water: 13.7 mi per TWRA, 16 mi per shops (depends on Boone Lake level). Sources: TWRA plan `https://www.tn.gov/content/dam/tn/twra/documents/fishing/trout/South-Holston-Tailwater-Trout-Fishery-Management-Plan.pdf`; `https://norrik.com/south-holston-river-fly-fishing-maps-float-routes-and-access-points/`; `https://howsyourriver.com/access_sites/emmett-bridge`.
5. **Travel time.** One published table (Middle Tennessee Fly Fishers, `https://www.middletennesseeflyfishers.org/south-holston-river.html`): TVA access 1 h 15; Big Springs 2.5–3 h; Weaver Pike 3.5–4 h; Rockhold 4 h; J. Forrest Thomas 3.5–5 h; Bluff City 5–6 h. A second source says 2–3 h to Bluff City (`https://www.appoutdoorsco.com/blog/south-holston-generation-schedule`). **They disagree by about 2×, and there is no gauge to settle it.** Ship the longer table as "arrives about", err early for safety, and label it as local knowledge.
6. **Regulations.** `https://www.tn.gov/twra/fishing-regs/trout-regulations.html`. 16–22 in protected slot; two reaches closed to all fishing Nov 1–Jan 31 for spawning.
7. **Audience.** TWRA 2019 creel: 19,441 trips, 116,203 angler-hours, 52% from out of state. Wild browns are 80–90% of the catch. At least five fly shops/guide outfits. Widely called one of the best brown trout tailwaters in the East.
8. **Gaps and risks.**
   - No gauges: no way to detect an unscheduled release except TVA's hourly observed number, which only reaches the page through the scraper.
   - The unit is pulsed briefly to refill the weir pool. Check whether those pulses appear as schedule blocks; if not, they will only show in observed data.
   - Seasonal closure reaches need to be shown on the access list (the equivalent of the Hooch delayed-harvest band).
   - No turbidity or temperature. The score must work without them.

### 3.2 Watauga River, TN

1. **Dam and operator.** Wilbur Dam (TVA), directly below Watauga Dam (TVA). The river responds to Wilbur.
2. **Schedule.** TVA RestApi `WL` (Wilbur) VERIFIED; `WTGT1` (Watauga) for context. On Dec 3 Wilbur showed one-hour "2 or more" blocks at 7 am and 7 pm, and a `lake-messages` note: "Wilbur will be spilling 240 cfs until further notice." **The notice text must be shown on the page**; it changes the base flow.
3. **USGS gauges.** `03486000` Watauga River at Elizabethton — flow and stage, live. No temperature or turbidity.
4. **Access points and 5. arrival times** (AGENT-FETCHED, South Holston Angler `https://www.southholstonangler.com/fly-fishing-watauga-river`):

   | Access | Type | Lat, lon | High water arrives |
   |---|---|---|---|
   | Wilbur Dam | Ramp | 36.3516, -82.1320 | 0 |
   | Siam Bridge | Ramp, wade | UNVERIFIED | ~45 min |
   | Hunter Bridge | Ramp, wade | 36.3677, -82.1687 | ~1 h 45 |
   | Lovers Lane / Hwy 19E | Ramp | 36.3565, -82.2234 | ~2 h 15 |
   | Riverside Park, Elizabethton | Wade | UNVERIFIED | ~2 h 20 |
   | Sycamore Shoals State Park | Wade | UNVERIFIED | ~2 h 45 |
   | Blevins Rd | Ramp | 36.3340, -82.2706 | ~3 h 30 |
   | Smalling Bridge | Top of Quality Zone | UNVERIFIED | — |
   | Persinger Bridge / Wagner Rd | Ramp, last take-out | UNVERIFIED | ~4 h 30 |

   About 16 mi of trout water. The Elizabethton gauge sits near the 2 h 15–2 h 45 points, so this table **can be validated** against gauge history (Phase 7).
6. **Regulations.** Same TWRA URL. Quality Trout Fishing Area, Smalling Bridge to the CSX bridges: 14 in minimum, 2 fish, no bait.
7. **Audience.** TWRA 2020 creel: 16,998 trips, 93,320 hours. Shares guides and shops with South Holston; anglers pick between the two each morning based on generation, which is a strong reason to ship both together.
8. **Gaps and risks.** Two dams in series; minimum flow delivered by spill; summer recreation releases; Boone Lake backwater at the bottom.

### 3.3 Toccoa River, GA

1. **Dam and operator.** Blue Ridge Dam, TVA. One unit.
2. **Schedule.** TVA RestApi `BRDG1` VERIFIED (the old code `BRDT1` returns `[]`). Dec 3: one generator 6–10 am, off otherwise; 146 cfs observed with the unit off.
3. **USGS gauges.** None between the dam and McCaysville. `03559500` Ocoee River at Copperhill, TN sits at the very bottom of the tailwater (the Toccoa becomes the Ocoee at the state line): flow, stage, temperature, live. `03558000` Toccoa near Dial is **above** the lake and tells you nothing about the tailwater.
4. **Access points** (AGENT-FETCHED; GA DNR says "only 5 public access points" on a "15-mile river stretch"):

   | Access | Type | Lat, lon | River miles below Tammen |
   |---|---|---|---|
   | TVA access at the dam | Wade, bank, canoe | 34.883, -84.281 (estimate) | just above |
   | Tammen Park | Ramp, ~0.5 mi wadeable | 34.8880, -84.2859 | 0 |
   | Curtis Switch | Ramp, ~1 mi of riffles | 34.9285, -84.3383 | 6.9 |
   | Horseshoe Bend Park | Ramp, park | 34.9698, -84.3626 | 12.3 |
   | McCaysville City Park | Ramp, park | 34.9861, -84.3679 | 14.2 |

   Sources: GA DNR story map `https://storymaps.arcgis.com/stories/edf6b24e19124be1b61ecbacdb572324`; `https://www.howsyourriver.com/access_sites/curtis-switch-boat-launch`.
5. **Travel time.** One sentence in Fly Fisherman: water takes "about two hours" to reach Curtis Switch (`https://www.flyfisherman.com/editorial/options-georgias-toccoa-river/451620`). Nothing published for Horseshoe Bend or McCaysville. **The Copperhill gauge lets us measure dam-to-bottom lag directly** from TVA observed discharge vs gauge stage; interpolate the middle points from that and the Curtis Switch figure.
6. **Regulations.** `https://georgiawildlife.com/Fishing/Trout`. Open year-round under general trout rules.
7. **Audience.** Fannin County is the legislated "Trout Capital of Georgia" (SNIPPET). DNR creel 2022–25: about 2 fish/hour. Several guide services. **Largest overlap with existing Hooch Watch users** (north Georgia, 90 minutes from Atlanta).
8. **Gaps and risks.**
   - Mostly private banks; wading is limited to the parks. The page should say so.
   - Summer water temperature has been a real problem during dam repairs (DNR). The Copperhill temperature reading is the only sensor, and it is at the warm end.
   - Generation and minimum-flow cfs figures in guide articles conflict. Use TVA observed discharge, not quoted numbers.

### 3.4 Tuckasegee River, NC

1. **Dams and operator.** Duke Energy. West Fork (Lake Glenville / Tuckasegee powerhouse) and East Fork (Cedar Cliff). Two independent release schedules that merge at the confluence.
2. **Schedule.** Duke hydro API, `riverName` `"West Fork"` and `"East Fork"` (section 2.2). VERIFIED. Three-day horizon.
3. **USGS gauges** (all live, VERIFIED):
   - `03508050` at SR 1172 near Cullowhee — flow, stage.
   - `03510577` at Barker's Creek — flow, stage, temperature, **turbidity**, conductance, pH. The only turbidity sensor on any new river.
   - `03513000` at Bryson City — flow, stage.
4. **Access points** (AGENT-FETCHED; miles below the forks confluence from Duke's mileage chart `https://assets.simpleviewinc.com/simpleview/image/upload/v1/clients/jacksoncountync/jackson_county_tuckasegee_river_mileage_chart_02153819-0e81-494a-b331-b5e9fdec3593.pdf`):

   | Access | Mile | Lat, lon |
   |---|---|---|
   | East LaPorte park | 3.5 | 35.2682, -83.1226 (SNIPPET) |
   | Lena Davis Landing | 8.4 | UNVERIFIED |
   | Locust Creek Access | 12.2 | UNVERIFIED |
   | C.J. Harris Access (ramp) | 17.7 | 35.3640, -83.2470 |
   | Dillsboro riverfront | 18.1 | 35.3677, -83.2524 |
   | Barkers Creek Access | 22.8 | 35.3890, -83.2950 |
   | Whittier Access | 29.0 | UNVERIFIED |
   | Ela Access | 32.0 | UNVERIFIED |

   About 32 mi of trout water. The delayed-harvest section (NC 107 bridge to just above the US 23/441 bridge, about 5.5 mi) is the main draw.
5. **Travel time. Published by the operator — VERIFIED** from Duke's arrival page on 2026-12-03. Hours after the release starts at the powerhouse:

   | Duke location (river mile above mouth) | West Fork only | East Fork only | Both |
   |---|---|---|---|
   | "Tuckasegee" (1.1 mi below confluence) | 1 h 28 | 1 h 28 | 1 h 17 |
   | Cullowhee Dam (41.3) | 5 h 01 | 4 h 31 | 4 h 08 |
   | Hwy 107 (37.0) | 7 h 00 | 6 h 13 | 5 h 43 |
   | Webster (35.3) | 7 h 41 | 6 h 48 | 6 h 16 |
   | Dillsboro (31.8) | 9 h 47 | 8 h 39 | 7 h 54 |
   | Barkers Creek (27.2) | 11 h 21 | 10 h 13 | 9 h 16 |
   | Whittier (20.1) | 14 h 01 | 12 h 28 | 11 h 31 |

   Recession uses the same offset from the release end. These are one day's values; confirm on a second day that the offsets are constant before hard-coding.

   Local shop figures differ: Tuckaseegee Fly Shop says East Fork reaches the Webster delayed-harvest water in "about 4 hours" and West Fork in "nearly 6" (`https://tuckflyshop.com/streamflow`), about two hours faster than Duke. Duke's times are for "most of the flow"; check against the Cullowhee and Barker's Creek gauges in Phase 7.
6. **Regulations.** `https://www.ncwildlife.gov` (digest). Delayed harvest: catch-and-release, single-hook artificials, Oct 1 to the first Saturday in June.
7. **Audience.** Jackson County markets itself as the "NC Trout Capital" and runs the WNC Fly Fishing Trail. About 49,000 trout a year stocked in the delayed-harvest water (2015 figure). Shop: Tuckaseegee Fly Shop (three locations). Mostly a wading audience, seasonal (Oct–June).
8. **Gaps and risks.**
   - Two schedules, different volumes: shop says East Fork adds ~450 cfs (ends wading for most), West Fork ~250 cfs (still wadeable). American Whitewater says 700 and 500. The engine needs "which fork" as an input, not just on/off.
   - Scheduled West Fork bypass whitewater releases add flow on calendar dates.
   - The river is not purely a tailwater here: rain matters. The Barker's Creek turbidity sensor helps.

### 3.5 White River below Bull Shoals, AR

1. **Dam and operator.** Bull Shoals Dam, USACE Little Rock District; power marketed and scheduled by SWPA. 8 units.
2. **Schedule.** SWPA daily page, column `BSD` (section 2.3), megawatts, today only. Observed release from CWMS (section 2.4) directly in the browser. Dec 3 data: 7 MW ≈ 700 cfs base; 115 MW ≈ 8,566 cfs (roughly 70–75 cfs per MW).
3. **USGS gauges** (VERIFIED live):
   - `07054501`, `07054502`, `07054527` near the dam — temperature and dissolved oxygen only.
   - `07057370` White River near Norfork (mile ~44) — flow, stage.
   - `07060500` at Calico Rock (mile 62) — flow, stage, temperature.
   - Plus CWMS `Hwy_341` flow. No turbidity anywhere.
4. **Access points** (AGENT-FETCHED from AGFC maps `https://www.agfc.com/wp-content/uploads/2023/05/bull_shoals_lake_tailwater.pdf`; miles are AGFC's, coordinates are estimates): Bull Shoals–White River State Park (0–2), White Hole (7), Wildcat Shoals (12), Cotter (18), Rim Shoals (24.5), Ranchette (28.5), Buffalo City (32), Cartney (36), Shipps Ferry (38), Norfork confluence (44), Red's Landing (49), Chesmond Ferry (59), Calico Rock (62), Mount Olive (74), Sylamore (79), Guion (92, end of trout water).
5. **Travel time.** One unofficial table (SNIPPET — the page could not be opened; `https://www.geocities.ws/made2flyfish/about_generation.html`): Gaston's 45 min, White Hole 1.5 h, Wildcat Shoals 3 h, Cotter 5 h, Rim Shoals 6 h, Buffalo City 9 h, Shipps Ferry 10 h, Norfork 14 h, Calico Rock 24 h. It also says water falls at about half the speed it rises. **Validate against the Norfork-area and Calico Rock gauges before shipping** (two good checkpoints at miles 44 and 62).
6. **Regulations.** `https://www.agfc.com/fishing/where-to-fish/trout-waters/`. Rules changed in 2025–26 after hatchery losses and are "until further notice". Seasonal closure below the dam Nov 1–Jan 31 (SNIPPET). Link only; do not restate limits.
7. **Audience.** The largest trout fishery in the region. USFWS study (2004, SNIPPET): over 1 million angler-days and $77.6M output for the White/Norfork tailwaters. Resort and guide economy (Cotter, Gaston's, Calico Rock).
8. **Gaps and risks.**
   - 92 miles and ~24 hours of travel: "what is the dam doing now" is the wrong question for most of the river. The page must be organised by access point.
   - Below mile 44, Norfork releases add in. Below mile 32 the Buffalo River adds unregulated, muddy water.
   - SWPA horizon is one day.
   - Most fishing is from boats and is possible at many flows, so the wade-centred scoring needs a boat mode keyed to number of units.
   - Central time.

### 3.6 Norfork tailwater (North Fork of the White), AR

1. Norfork Dam, USACE / SWPA. 2 units.
2. SWPA column `NFD`; CWMS observed flow and temperature (VERIFIED live).
3. USGS `07060000` North Fork below Norfork Dam — temperature, dissolved oxygen.
4. 4.8 miles: Quarry Park (ramp and walk-in, mile 0), Bill Ackerman / River Ridge walk-in (~3.5), Norfork Access at the confluence (4.8). AGFC map: `https://www.agfc.com/wp-content/uploads/2023/05/tp_norforktailwater2010.pdf`.
5. No published travel time; the reach is short (likely under 2 hours end to end — inference, UNVERIFIED).
6. Same AGFC pointer. Catch-and-release area mid-reach.
7. Same hub and audience as the White; famous for large fish in a small river.
8. Low dissolved oxygen July–November is documented. Ship as a section of the White River page, not a separate river.

### 3.7 Clinch River below Norris, TN

1. Norris Dam, TVA. 2 units. A weir below the dam.
2. TVA RestApi `NRST1` VERIFIED.
3. **No live USGS gauge** on the tailwater (bounding-box query returned nothing).
4. Access (AGENT-FETCHED): Songbird canoe access 36.2219, -84.0905; weir dam (UNVERIFIED coords); Miller Island ramp 36.2042, -84.0883; Peach Orchard ramp 36.1909, -84.1196; Hwy 61 bridge ramp, Clinton 36.1236, -84.1138. About 13 mi.
5. Orvis report: "4-5 hours for the water released from Norris to reach" Hwy 61 (`https://fishingreports.orvis.com/southeast/tennessee/clinch-river`). One end-point only; interpolate by distance.
6. Same TWRA URL. 14–20 in protected slot, dam to Hwy 61.
7. Knoxville-area audience; Tennessee record brown trout water.
8. No gauges, one travel-time figure, mostly private banks. Cheap to add (config only) but the weakest model of the TVA group.

### 3.8 Caney Fork below Center Hill, TN

1. Center Hill Dam, USACE Nashville District.
2. **Two sources:** TVA RestApi `CEHT1` (generator count, 2 days) and the CWMS 5-day cfs forecast, browser-direct (section 2.4). Both VERIFIED and they agreed. One unit ≈ 3,956 cfs; base 250 cfs. `lake-messages` on Dec 3: "Center Hill orifice gate will be open until further notice."
3. USGS `03424860` Caney Fork at Stonewall — flow, stage — near the mouth, ~26 mi down.
4. Access (AGENT-FETCHED / SNIPPET mix): Buffalo Valley and Long Branch ramps at the dam; Happy Hollow ramp (~5.5 mi); Betty's Island (~10.5 mi); Kirby Road bridge (~11.5 mi); Gordonsville / I-40 welcome centre. Coordinates not gathered — the build agent must source them (TWRA, USACE).
5. **No credible travel-time table exists.** Derive dam-to-Stonewall lag from CWMS dam release vs the USGS gauge, and interpolate. Mark as estimated.
6. Same TWRA URL.
7. Nashville's home trout river: large metro audience, many novice waders. A November 2026 rescue at Betty's Island after generation started was reported (SNIPPET).
8. Sparse verified access data; SEO-spam pages already target "Center Hill generation schedule"; several sources wrongly send anglers to TVA for a Corps dam.

### 3.9 Little Red River below Greers Ferry, AR

1. Greers Ferry Dam, USACE / SWPA. 2 units; one unit 2,500–3,900 cfs (AGENT-FETCHED, Fly Fisherman). No minimum flow found: 38 cfs observed with units off.
2. SWPA column `GFD`; CWMS observed release (VERIFIED).
3. USGS `07076000` near Heber Springs — temperature, DO. `07076517` near Dewey — flow, stage, temperature.
4. Access (AGENT-FETCHED, 2010 article; AGFC map not located): JFK Park (0), Cow Shoals (5.5), Winkley / Swinging Bridge (10), Libby Shoal (15), Lobo (~17), Dripping Springs (UNVERIFIED mile), Pangburn (24), Ramsey (~29).
5. Travel time (SNIPPET, same unofficial page as the White): Cow Shoals 3 h, Winkley 4 h, Lobo 5 h, Dripping Springs 10 h, Ramsey 12 h. Validate against the Dewey gauge.
6. Same AGFC pointer.
7. Former world-record brown trout (40 lb 4 oz, 1992). Little Rock is an hour away.
8. Old mileage and timing sources; all-or-nothing flow; private banks.

### 3.10 Hiwassee River below Apalachia, TN

1. Apalachia Dam and powerhouse, TVA. Water reaches the powerhouse through a tunnel, so the trout water starts at the powerhouse, not the dam. 2 units.
2. TVA RestApi `HADT1` VERIFIED.
3. USGS `03556590` Hiwassee above Reliance — **temperature only**.
4. Access: Powerhouse ramp 35.1806, -84.4435; Towee Creek; Big Bend; Reliance ramp 35.1877, -84.4971; Gee Creek 35.2323, -84.5505; Hwy 411 bridge. Source: `https://hiwassee.tu.org/maps/`.
5. "2.5 to 3 hours to reach Reliance" (`https://www.southeasternanglers.com/the-rivers/hiwassee-river-fly-fishing-guide-service.html`).
6. Same TWRA URL. Delayed harvest Oct 1–Feb 28 on the upper section.
7. Well-known dry-fly river; Chattanooga and north-Georgia audience; heavy summer rafting.
8. Summer recreation release calendar is separate from the daily schedule (UNVERIFIED hours).

### 3.11 Cumberland River below Wolf Creek, KY

1. Wolf Creek Dam, USACE Nashville District.
2. TVA RestApi `WLCK2` VERIFIED; CWMS forecast series exists by name (fetch not tested). Observed release live via CWMS.
3. USGS `03414002` at Long Bottom near Rowena — stage, temperature, DO. `03414100` at Burkesville — flow, stage.
4. Access with miles and estimated coordinates from the KDFWR Blue Water Trail map (`https://fw.ky.gov/Education/Documents/bluewatertrail_cumberlandriver.pdf`): Kendall Recreation Area (~0.3), Little Indian Creek (~2), Helm's Landing (~4.7), Long Bar (~10), Rockhouse (~11), Winfrey's Ferry (~16), then Burkesville and others. 75 mi of trout water.
5. No published table. Derive from the two gauges.
6. `https://app.fw.ky.gov/fisheries/waterbodydetail.aspx?wid=186`.
7. Kentucky's premier trout water; boat fishery; smaller online audience than the Tennessee and Arkansas rivers.
8. Same long-river problem as the White.

### 3.12 Nantahala River, NC

1. Duke Energy. Lower river below the powerhouse is the tailwater; the upper delayed-harvest reach is a bypass channel with its own scheduled recreation releases.
2. Duke hydro API, `riverName` `"Nantahala"` VERIFIED ("No Flow Release" on all three days on Dec 3). American Whitewater reported a powerhouse shutdown Nov 1 to mid-January.
3. USGS `03505550` near Hewitt — flow, stage.
4. Duke public launch 35.2740, -83.6811 (mile 0.16); Ferebee Park 35.3030, -83.6534 (mile 2.87); NOC take-out (mile 8.06).
5. About 3 hours to NOC (SNIPPET, 2008).
6. NCWRC digest. Upper reach delayed harvest.
7. In Trout Unlimited's "100 best" list; but generation is driven by rafting and runs most of the day in season, so the angler question is simple ("is the plant on").
8. Low marginal value. Add only because the Duke scraper makes it nearly free.

### 3.13 Deferred or skipped

- **Elk (Tims Ford), Holston (Cherokee), Obey (Dale Hollow):** schedules are available for free through the TVA scraper, but there are no gauges on the trout water, little access data, and small or seasonal audiences. Add later as "schedule-only" pages if the lite engine makes that trivial.
- **Savannah below Hartwell:** about one mile of river before Lake Russell, put-and-take, no live gauge. Skip.

---

## 4. Architecture

### 4.1 Principles

- Stay a static site on GitHub Pages plus scheduled scrapers. Nothing found requires a server. (CWMS and USGS are browser-direct; TVA, Duke and SWPA lack CORS and are scraped.)
- No build step. Plain ES modules, loaded by the browser.
- The Chattahoochee page keeps its URL, its data files and its behaviour at every commit.
- One HTML shell and one engine per model tier, not one HTML file per river.

### 4.2 Two model tiers

The current engine cannot run on a river without a gauge chain. Rather than force every river into it:

| Tier | Used by | Inputs | What it shows |
|---|---|---|---|
| **`full`** | Chattahoochee only (for now) | Everything in today's `index.html`: fitted `PROFILE`, `REL_FIT`, flow-routing kernels, turbidity and rain models, motor/drift trips | Exactly today's page |
| **`lite`** | Every new river | Schedule blocks, dam observed discharge, per-access arrival/recession offsets, optional gauges | Release timeline per access, wade/boat window, score from water state + daylight (+ temperature/turbidity where a sensor exists), best-time strip, schedule horizon notice |

A river can graduate from `lite` to `full` when Phase 7's calibration tooling has fitted its profile. Do not try to generalise the Hooch turbidity/rain model in v1.

### 4.3 File layout

```
index.html                      # stays: the Chattahoochee page (root URL unchanged)
r/index.html                    # new: generic river shell; reads ?river= or path slug
rivers/index.json               # list of rivers: slug, name, state, tier, status
rivers/chattahoochee.json       # extracted config (Phase 1)
rivers/south-holston.json
rivers/...
js/core.js                      # shared: time/format helpers, sun(), USGS fetch+cache, charts
js/sources.js                   # schedule loader (normalised format), CWMS fetch
js/engine-full.js               # today's model, parameterised by config
js/engine-lite.js               # new
js/ui-full.js / js/ui-lite.js   # rendering
scripts/lib/schedule.py         # normalised writer, merge, 45-day prune, sanity checks
scripts/scrape_tva.py           # one run, many dams (ids from rivers/*.json)
scripts/scrape_duke.py
scripts/scrape_swpa.py
scripts/scrape_schedule.py      # existing Buford scraper — untouched until Phase 8
scripts/scrape_morganfalls.py   # untouched
data/schedule.json              # existing Buford file — untouched
data/morganfalls.json           # untouched
data/dams/<dam-id>.json         # new normalised schedule + observed, one per dam
data/status.json                # per-source last success, last error, row counts
tests/fixtures/                 # saved real payloads for each source
tests/                          # parser tests + engine snapshot tests
```

Per-slug pretty URLs (`/south-holston/`) are tiny stub files that load the shell: `<river>/index.html` containing a redirect-free copy of the shell with the slug set. Generate them from `rivers/index.json` with a small script so they cannot drift.

### 4.4 River config (schema sketch)

```jsonc
{
  "slug": "south-holston",
  "name": "South Holston River",
  "subtitle": "below South Holston Dam, Tennessee",
  "tier": "lite",
  "tz": "America/New_York",
  "center": {"lat": 36.50, "lon": -82.17},          // sun times, NWS forecast point
  "units": "mi",
  "dams": [{
    "id": "tva-SHDT1", "name": "South Holston Dam", "operator": "TVA",
    "schedule": {"type": "tva", "location": "SHDT1"},
    "observed": {"type": "tva"},                     // or {"type":"cwms","office":"LRN","series":"..."} or {"type":"usgs","site":"..."}
    "valueKind": "generators",                       // "generators" | "mw" | "cfs" | "onoff"
    "releaseThreshold": 1,                           // value at or above this = a release
    "cfsPerUnit": {"0": 90, "1": 1490},              // display estimate; refine from observed
    "phone": "800-238-2264",
    "sourceUrl": "https://www.tva.com/environment/lake-levels#SHDT1"
  }],
  "gauges": [],                                       // {site, name, mile, params:[...], role}
  "access": [{
    "id": "big-springs", "name": "Big Springs Rd", "mile": 7.9,
    "lat": 36.4975, "lon": -82.1616, "type": "ramp", "wade": "limited",
    "arrive": 2.75, "recede": null,                  // hours after dam on / after dam off
    "note": "", "source": "https://..."
  }],
  "travel": {"confidence": "local-knowledge", "source": "https://...", "recedeFactor": 2.0},
  "scoring": {"wadeMaxUnits": 0, "boatMaxUnits": 1, "tempMaxF": 68, "turbBands": null},
  "zones": [{"name": "Spawning closure", "fromMile": 0, "toMile": 0, "from": "11-01", "to": "01-31", "kind": "closed"}],
  "regs": {"url": "https://www.tn.gov/twra/fishing-regs/trout-regulations.html", "summary": "…one line…"},
  "notes": ["TVA can change releases without notice."],
  "months": null                                      // optional seasonal text; omit for v1
}
```

Tuckasegee uses two entries in `dams` and an `arrive` object keyed by source: `{"west": 7.0, "east": 6.2, "both": 5.7}`.

The Chattahoochee config holds what is hard-coded today: `SITES`, `GAUGES`, `RAIN_SITES`, `LAUNCHES`, `SHORT`, `PROFILE`, `REL_FIT`, `TURB_SEASON`, `TURB_BANDS`, `TURB_GAUGES`, `RAIN_IN`, `Q_GAUGES`, `mwCfs` coefficients, `DRIFT_KMH` and stretch factors, `MOTOR_KMH`, `DH`, `MONTHS`, `LAT`/`LON`, release thresholds, the Morgan Falls second dam, page title and footer text.

### 4.5 Normalised schedule file (`data/dams/<id>.json`)

```jsonc
{
  "dam": "tva-SHDT1", "source": "https://www.tva.com/RestApi/generation-releases/SHDT1",
  "updated": "2026-12-03T21:30Z",          // last successful fetch
  "tz": "America/New_York", "valueKind": "generators",
  "blocks":   [{"start": "2026-12-03T11:00Z", "end": "2026-12-03T16:00Z", "value": 1, "raw": "1"}],
  "observed": [{"t": "2026-12-03T16:00Z", "cfs": 1495, "tailwaterFt": 1487.69}],
  "message": "", "horizon": "2026-12-05T06:00Z"
}
```

- **All instants in UTC.** Scrapers convert from the source's stated zone. The existing page builds times with the browser's local zone (`new Date(y, m-1, d, hour)`), which is wrong for anyone viewing from another zone and wrong for Central-time rivers. The new loader must not repeat that.
- Rolling 45 days, merged on each run (same as today).
- Never overwrite good data with an empty or malformed response. Write `data/status.json` with the failure instead.
- `observed` matters most for TVA rivers with no USGS gauge: the scraper is the only path for measured discharge to reach the page, and accumulating it builds the history Phase 7 needs.

### 4.6 Scrapers

One script per operator, each looping over the dams named in `rivers/*.json`.

| Script | Dams | Notes |
|---|---|---|
| `scrape_tva.py` | All TVA and Cumberland dams in configs | `Accept: application/json`; parse time ranges (`Noon`, `Midnight`, zone suffix); `"2 or more"` → 2; strip commas; fetch `generation-releases`, `observed-data-48-hours`, `lake-messages`; 1 s between requests; empty array = failure |
| `scrape_duke.py` | West Fork, East Fork, Nantahala | One request for everything; skip "No Flow Release" rows; Eastern time |
| `scrape_swpa.py` | Bull Shoals, Norfork, Greers Ferry | Fetch all seven weekday pages; parse header date; keep only pages dated today or later; hour-ending → start/end; Central time |
| (none) | CWMS, USGS | Browser-direct |

Each parser is a pure function `parse(text) -> blocks` so it can be unit-tested against saved fixtures.

### 4.7 The scheduled job

- Keep one workflow. Steps: existing Buford scraper, Morgan Falls, then TVA, Duke, SWPA, each `continue-on-error: true`, then one commit covering `data/`.
- Add a `concurrency` group so overlapping runs cannot race on push.
- **Trigger:** GitHub's `schedule` is unreliable (the 6–20 hour gaps already seen). Keep it as a backstop and add an outside timer calling `workflow_dispatch` every 30–60 minutes. This needs a fine-grained GitHub token with Actions write on this one repo, stored at the timer service — a user decision (section 6).
- **Staleness must be visible.** Every river page shows "schedule last checked HH:MM" from `updated`, and a warning banner if it is older than 3 hours. The Chattahoochee page already does a version of this.
- Commit volume: about 24–48 small commits a day. Acceptable; squash is not needed. If repo growth becomes a concern, move `data/` to an orphan branch served by Pages later.

### 4.8 URL and domain strategy — recommendation and trade-offs

| Option | Pros | Cons |
|---|---|---|
| **A. Paths on hoochwatch.com** (`hoochwatch.com/south-holston/`) | Zero cost, zero DNS work, one repo, existing domain authority, ships today | "Hooch" means the Chattahoochee; a South Holston angler in Bristol may not trust or remember it |
| B. Subdomains (`southholston.hoochwatch.com`) | None meaningful | Same brand problem, plus one GitHub Pages repo or a proxy per subdomain; splits search authority |
| **C. Umbrella brand on a new domain** (`<brand>.com/south-holston/`), hoochwatch.com kept for the Chattahoochee | Brand fits every river; one domain accumulates search authority; room for a landing page and river picker | Needs a name and a purchase; GitHub Pages allows one custom domain per repo, so hoochwatch.com needs either a second small repo or a DNS-level redirect; some SEO restart |

**Recommendation: build on A now, structured so C is a one-day move.** All internal links and data fetches are relative, so the site does not care what domain it is on. Ship v1 rivers at `hoochwatch.com/<slug>/`. When the user picks an umbrella name, make the new domain the repo's custom domain, serve the Chattahoochee at `<brand>.com/chattahoochee/`, and point hoochwatch.com at it with a redirect (registrar/Cloudflare forwarding, or a one-file second repo). Deciding the brand should not block Phases 0–4.

One thing to settle before Phase 3: whether `hoochwatch.com/` stays the Chattahoochee page (recommended, no change for current users) or becomes a river picker.

---

## 5. Phased build plan

Conventions for the build agent:

- Use `/usr/bin/git` and `/usr/bin/python3` on this Mac.
- Python scrapers use the standard library only, run with `python3 -I`, as today.
- Serve locally with `/usr/bin/python3 -m http.server` from the repo root and check in a browser. USGS and CWMS calls work from localhost.
- Do not rename or change the format of `data/schedule.json` or `data/morganfalls.json` before Phase 8.
- Sample payloads from this research are in `/private/tmp/claude-501/s/830626869885/scratchpad/fixtures/` but that folder may be cleared. **Re-capture fresh fixtures as the first step of each scraper phase.**

### Phase 0 — Safety net and scheduler fix

Tasks

1. Add a snapshot test harness for the current page: load `index.html`'s script in a headless browser (or extract the pure functions under Node) with a **frozen clock** and **saved inputs** (a USGS 31-day response for the eight sites, `data/schedule.json`, `data/morganfalls.json`). Record outputs of `schedReleases`, `relProf`, `stateAt`, `fishQ`, `tripScore`, `dayWindows`, `flowAt`, `simulateDrift` for about 20 launch/boat/time combinations into a golden JSON file.
2. Save a full-page screenshot and the rendered text of each panel under the same frozen inputs.
3. Add the `concurrency` group to the workflow.
4. Document (in the workflow file comments) the outside-timer setup; do not create accounts.

Acceptance

- Running the harness twice gives identical output.
- Golden file committed; test passes against untouched `index.html`.
- Local only. The timer itself is verified live by the user after they create the token.

### Phase 1 — Extract the Chattahoochee into config, no visible change

Tasks

1. Create `rivers/chattahoochee.json` holding every constant listed in section 4.4.
2. Split the inline script into `js/core.js`, `js/engine-full.js`, `js/ui-full.js`. `index.html` loads the config, then the modules. Replace each hard-coded constant with a config read. Keep function bodies otherwise identical.
3. Replace hard-coded strings that name the river, dam, gauges, phone numbers and footer with config fields.
4. Keep the `localStorage` keys (`medlockTrip`, `usgsCacheV4`) so returning users keep their settings.

Acceptance

- Phase 0 golden test passes with zero diffs.
- Screenshot diff against Phase 0 is empty (or limited to anti-aliasing).
- `grep` finds no USGS site number, ramp name or "Buford" in `js/*.js`.
- Page works offline-first exactly as before (cached USGS data path).
- Local verification is sufficient. After deploy, load hoochwatch.com once and compare with the screenshot.

### Phase 2 — Normalised schedules, TVA scraper, lite engine, South Holston

Tasks

1. Capture fixtures: `generation-releases`, `observed-data-48-hours`, `lake-messages` for `SHDT1`, `WL`, `BRDG1`, `NRST1`, plus one Central-time dam (`CEHT1`) and one empty-array response.
2. `scripts/lib/schedule.py`: normalised writer, merge, prune, refuse-to-overwrite-with-empty, `data/status.json`.
3. `scripts/scrape_tva.py` with a pure parser. Unit tests cover: `Noon`, `Midnight`, `Midnight - Midnight`, `"2 or more"`, comma numbers, EST/EDT/CST/CDT to UTC, a block crossing midnight, the DST change days, empty array, HTML-instead-of-JSON.
4. `js/sources.js`: load `data/dams/<id>.json`; turn blocks into release events `{on, off, value, src}`; merge with observed discharge (observed wins for the past).
5. `js/engine-lite.js`: for an access point and a time, return water state (`low` / `rising` / `high` / `falling`) from release events and the access's `arrive`/`recede` offsets; a 0–100 score from state, daylight and (if present) temperature; day windows.
6. `js/ui-lite.js` and `r/index.html`: access picker, wade/boat toggle, "fish at" time picker, verdict and score, release timeline at the chosen access, best-times strip for each scheduled day, dam observed-discharge chart (48 h), operator message banner, schedule-freshness line, regulations link, source credits. Reuse the existing CSS.
7. `rivers/south-holston.json` from section 3.1. Spot-check every coordinate on a map. Mark the arrival table's source and "local knowledge" confidence in the UI.
8. Add the TVA step to the workflow.

Acceptance

- Parser tests pass on fixtures (local).
- `python3 -I scripts/scrape_tva.py` run locally writes `data/dams/tva-SHDT1.json` whose blocks match what `https://www.tva.com/environment/lake-levels#SHDT1` shows at that moment (live check, manual).
- With a fixture schedule and frozen clock, the South Holston page shows the correct "water arrives at Big Springs" time (dam on + 2.75 h) and flips to "low" after the recession offset.
- Viewing the page with the computer's time zone set to Pacific still shows Eastern river times, labelled as such.
- A deliberately stale `updated` value shows the warning banner.
- Chattahoochee golden test still passes.
- Live-only: the scheduled workflow commits TVA data; Cloudflare does not block the GitHub runner. **If the runner gets a 403 or HTML challenge, stop and report** — fallbacks are a different runner network (a Cloudflare Worker cron fetching and committing via the GitHub API) and need a user decision.

### Phase 3 — Watauga, Toccoa, Clinch (config only) and the river picker

Tasks

1. `rivers/watauga.json`, `rivers/toccoa.json`, `rivers/clinch.json` from sections 3.2, 3.3, 3.7.
2. Engine: optional USGS gauge support in the lite tier — show flow/stage/temperature tiles and a 48 h chart when `gauges` is non-empty (Watauga `03486000`; Toccoa `03559500`).
3. Engine: `zones` rendering (closures, quality zones, delayed harvest) on the access list.
4. `rivers/index.json` and a picker (a header menu on every page; and a simple list page at `/rivers/`). Generate per-slug stub pages.
5. Show the operator `message` prominently (Wilbur spill notice).

Acceptance

- Each new page loads with live data and no console errors.
- Watauga page shows the Elizabethton gauge; Toccoa shows Copperhill temperature.
- Adding a river required no change to `js/*.js` beyond tasks 2–3 (check the diff).
- Chattahoochee golden test passes.
- Live-only: all four TVA dams refresh on schedule.

### Phase 4 — Duke scraper and the Tuckasegee

Tasks

1. Capture fixtures from `rivers/active-run` on two different days, including a "No Flow Release" row.
2. `scripts/scrape_duke.py` + tests. Writes `data/dams/duke-west-fork.json`, `duke-east-fork.json`, `duke-nantahala.json`.
3. Engine: multiple dams feeding one river; per-source arrival offsets with a `both` case when releases overlap; water state driven by which fork is running (West only = "raised, wadeable with care"; East or both = "high").
4. On two separate days, compare the offsets in section 3.4 with Duke's arrival page. If they are not constant, record what they depend on and report before hard-coding.
5. `rivers/tuckasegee.json`; turbidity and temperature tiles from `03510577`; reuse the existing `TURB_BANDS` as a starting point, labelled provisional.
6. Delayed-harvest zone with season dates.

Acceptance

- Parser tests pass.
- For a fixture day, the page's arrival times at Webster and Dillsboro match Duke's arrival page for that day within 5 minutes.
- Turbidity tile shows the live Barker's Creek value.
- Live-only: scheduled refresh works from the GitHub runner.

### Phase 5 — SWPA scraper, CWMS in the browser, White + Norfork, Little Red

Tasks

1. Capture all seven SWPA weekday pages (some will be stale by design — keep them as fixtures).
2. `scripts/scrape_swpa.py` + tests: header-date parsing, stale-page rejection, hour-ending conversion, Central time, the blank separator rows every six hours, column lookup by project abbreviation rather than fixed index.
3. `js/sources.js`: CWMS fetch with caching, mirroring the USGS cache.
4. Fit MW→cfs per dam from a few weeks of SWPA schedule vs CWMS observed (the Hooch `mwCfs` approach). Store coefficients in config.
5. Long-river UI: group access points by section; show per-access "release from N hours ago is here now"; boat mode keyed to units running; Norfork inflow note below mile 44.
6. `rivers/white.json` (with Norfork as a second dam and a short second access list), `rivers/little-red.json`. Source every coordinate; the research gave miles but mostly estimated coordinates.
7. Before shipping the unofficial travel tables, check them against gauge lags at mile 44 and mile 62 (White) and Dewey (Little Red). Adjust and record the method.

Acceptance

- Parser tests pass, including rejecting a page dated last week.
- Bull Shoals observed release on the page matches the CWMS value at that hour.
- Travel offsets at the two gauge checkpoints are within 20% of measured lag, or the config is corrected.
- Times display in Central with the zone labelled.
- Live-only: SWPA refresh; note in the plan follow-up what time tomorrow's page actually appears.

### Phase 6 — CWMS forecast rivers: Caney Fork, Cumberland

Tasks

1. `schedule.type: "cwms-forecast"` handled in the browser: read the 5-day cfs forecast directly; mark days 3–5 "tentative".
2. Cross-check against the TVA generator schedule for the same dam (already scraped); if they disagree for today or tomorrow, show both and flag it.
3. Confirm the Wolf Creek and Dale Hollow forecast series fetch with real values.
4. Source access coordinates from TWRA / USACE / KDFWR. Derive dam-to-gauge lag (Stonewall; Rowena and Burkesville).
5. `rivers/caney-fork.json`, `rivers/cumberland.json`.

Acceptance

- Caney Fork page shows five days of schedule; the first two match TVA's generator blocks.
- No scraper was added for these rivers.

### Phase 7 — Calibration tooling (upgrades accuracy; can run alongside 3–6)

Tasks

1. Generalise `research/flow/*.py` into a script that takes a dam discharge series (USGS, CWMS, or accumulated TVA observed) and a downstream gauge, finds release on/off events, and reports median lag to first rise, peak, and recession.
2. Run it for Watauga (Elizabethton), Toccoa (Copperhill), Tuckasegee (Cullowhee, Barker's Creek), White (Norfork, Calico Rock), Little Red (Dewey), Caney Fork (Stonewall), Cumberland (Burkesville).
3. Replace "local knowledge" offsets with measured ones where they exist; set `travel.confidence` to `"measured"` and show that in the UI.

Acceptance

- Each run writes a short results file under `research/<river>/` with the number of events used.
- No river's config changes without a recorded measurement behind it.

### Phase 8 — Later

- Hiwassee, Nantahala, and schedule-only pages for Elk, Holston, Obey.
- Move the Chattahoochee to the normalised schedule format and under the shell, behind the golden test.
- Domain move if the user chooses option C.
- Per-river seasonal text (`months`), written with local input.

### What can and cannot be verified locally

| Local | Live only |
|---|---|
| Parser tests on fixtures | GitHub runner reaching TVA through Cloudflare |
| Engine and golden tests with a frozen clock | Outside timer triggering the workflow |
| Pages against live USGS and CWMS (CORS allows localhost) | GitHub Pages serving new paths under the custom domain |
| Running each scraper by hand from this Mac | When TVA, Duke and SWPA actually post the next day |
| Time-zone display | Push races between overlapping runs |

---

## 6. Open decisions for the user

1. **Brand and domain.** Stay on hoochwatch.com paths for now (recommended), and pick an umbrella name later? Or pick the name first? Any name's availability is unchecked.
2. **Root page.** Does `hoochwatch.com/` stay the Chattahoochee page (recommended) or become a river picker?
3. **v1 river set.** Recommended: South Holston, Watauga, Toccoa, Tuckasegee. The alternative is to pull the White forward for audience size at the cost of a third scraper and the long-river UI.
4. **Outside scheduler.** Which service (cron-job.org or similar), and are you willing to create a fine-grained GitHub token (Actions write, this repo only) for it? This is the only account or secret the plan needs. No source requires an API key.
5. **Unofficial endpoints.** TVA's RestApi and Duke's API are public but undocumented, and TVA's site sits behind Cloudflare. Are you comfortable depending on them, with a phone number and source link shown as fallback? Worth a quick read of each operator's terms of use before launch; I did not review them.
6. **Travel-time honesty.** Several rivers will launch with arrival times from fly-shop tables rather than measurements, and South Holston's two sources disagree by about 2×. Recommended: ship them labelled "local estimate", biased early for safety, and upgrade as Phase 7 measures them. Confirm that is acceptable.
7. **Scope of new-river pages.** New rivers get the simpler lite page (no motor-up/float-back planner, no rain-stain forecast, no drift calculator). Is that acceptable for v1, or is drift time between ramps a must-have on the float rivers (South Holston, Watauga, White)?
8. **Access data ownership.** Coordinates and ramp notes need a human check per river. Do you want to review each river's access list before it goes live, or have the build agent verify against maps and ship?
9. **Regulations text.** Recommended: one line plus a link to the state agency, with seasonal closures shown as zones. Arkansas rules are in flux, so link only there.

---

## 7. Known unknowns

- When SWPA posts the next day's page, and whether weekend pages go up on Friday.
- Whether TVA lists South Holston's short weir-refill pulses as schedule blocks.
- Whether Duke's Tuckasegee arrival offsets are truly constant (one day observed).
- Whether the Wolf Creek and Dale Hollow CWMS forecast series return data (names exist; fetch untested).
- Whether TVA's Cloudflare rules treat GitHub-hosted runners differently from this Mac.
- Operators' terms of use for automated access.
- Most access-point coordinates.
