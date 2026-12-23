"""Capture a frozen input set for the Chattahoochee page golden test.

Saves the exact USGS and NWS responses the page asks for, plus copies of data/schedule.json and
data/morganfalls.json, into tests/fixtures/chatt/, and records the capture time as the frozen clock.
Run once (re-run only to deliberately refresh the golden inputs, then re-record the goldens):
    /usr/bin/python3 -I tests/capture_chatt.py
"""
import sys, json, time, shutil, pathlib, urllib.request
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "fixtures" / "chatt"
UA = {"User-Agent": "Mozilla/5.0 (river-watch test fixture capture)"}
SITES = dict(dam='02334430', settles='02334653', med='02335000', atl='02336000', buf='02334500', pow='02335880', ros='02335450', mfd='02335815')
RAIN = ['02335000', '02334885', '02335350', '02335700', '02335810', '02335880']
GAUGES = ['02334430', '02334500', '02334653', '02335000', '02335450', '02335815', '02336000']
base = "https://waterservices.usgs.gov/nwis/iv/?format=json&siteStatus=all&period=P6D"
urls = [f"{base}&sites={SITES['dam']}&parameterCd=00060",
        f"{base}&sites={SITES['med']}&parameterCd=00060,00065,63680,99407,00010,00045",
        f"{base}&sites={SITES['atl']}&parameterCd=00060,00065,63680,99407,00010",
        f"{base}&sites={SITES['buf']},{SITES['pow']}&parameterCd=63680",
        f"{base}&sites={SITES['settles']},{SITES['ros']},{SITES['mfd']}&parameterCd=00060",
        f"{base}&sites={','.join(x for x in RAIN if x != SITES['med'])}&parameterCd=00045"]
urls += [f"https://waterservices.usgs.gov/nwis/iv/?format=json&siteStatus=all&period=P2D&sites={s}&parameterCd=00065" for s in GAUGES]
OUT.mkdir(parents=True, exist_ok=True)
now = int(time.time() * 1000)
m = {}
def trim(j):
    """Keep only the fields the page reads (site, parameter, dateTime/value), to keep fixtures small."""
    ts = [{"sourceInfo": {"siteCode": [{"value": t["sourceInfo"]["siteCode"][0]["value"]}]},
           "variable": {"variableCode": [{"value": t["variable"]["variableCode"][0]["value"]}]},
           "values": [{"value": [{"value": v["value"], "dateTime": v["dateTime"]} for v in b["value"]]} for b in t["values"]]}
          for t in j["value"]["timeSeries"]]
    return {"value": {"timeSeries": ts}}
def get(u, name, accept=None):
    h = dict(UA)
    if accept: h["Accept"] = accept
    body = urllib.request.urlopen(urllib.request.Request(u, headers=h), timeout=90).read()
    j = trim(json.loads(body)) if "waterservices" in u else json.loads(body)
    (OUT / name).write_text(json.dumps(j, separators=(",", ":")))
    m[u] = name
    time.sleep(1)
    return j
if "--trim-only" in sys.argv:   # re-trim already captured files without fetching
    for f in OUT.glob("usgs-*.json"): f.write_text(json.dumps(trim(json.loads(f.read_text())), separators=(",", ":")))
    raise SystemExit("trimmed")
for i, u in enumerate(urls):
    get(u, f"usgs-{i:02d}.json")
pt = get("https://api.weather.gov/points/33.9972,-84.2019", "nws-points.json", "application/geo+json")
get(pt["properties"]["forecastHourly"], "nws-hourly.json", "application/geo+json")
for f in ("schedule.json", "morganfalls.json", "baselines.json"):
    shutil.copy(ROOT / "data" / f, OUT / f)
m["data/schedule.json"] = "schedule.json"
m["data/morganfalls.json"] = "morganfalls.json"
m["data/baselines.json"] = "baselines.json"
(OUT / "map.json").write_text(json.dumps({"now": now, "files": m}, indent=1))
print("captured", len(m), "responses; frozen now =", now)
