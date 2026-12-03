"""Freeze inputs for the lite river page tests: copies of data/dams/*.json and the USGS gauge responses
each page asks for, into tests/fixtures/lite/. Frozen clock = capture time.
    /usr/bin/python3 -I tests/capture_lite.py"""
import json, time, shutil, pathlib, urllib.request
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "tests/fixtures/lite"; OUT.mkdir(parents=True, exist_ok=True)
files = {}
for f in sorted((ROOT / "data/dams").glob("*.json")):
    shutil.copy(f, OUT / f.name); files[f"data/dams/{f.name}"] = f.name
for r in json.loads((ROOT / "rivers/index.json").read_text())["rivers"]:
    if r["tier"] != "lite": continue
    G = json.loads((ROOT / f"rivers/{r['slug']}.json").read_text()).get("gauges", [])
    if not G: continue
    params = ",".join(dict.fromkeys(p for g in G for p in g["params"]))
    url = f"https://waterservices.usgs.gov/nwis/iv/?format=json&siteStatus=all&period=P2D&sites={','.join(g['site'] for g in G)}&parameterCd={params}"
    body = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (river-watch test fixture capture)"}), timeout=60).read()
    (OUT / f"usgs-{r['slug']}.json").write_text(json.dumps(json.loads(body), separators=(",", ":"))); files[url] = f"usgs-{r['slug']}.json"
    time.sleep(1)
(OUT / "map.json").write_text(json.dumps({"now": int(time.time() * 1000), "files": files}, indent=1))
print(len(files), "fixtures")
