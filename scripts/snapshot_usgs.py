"""Save 31 days of USGS gauge readings for the Chattahoochee page into data/usgs.json.

USGS can take 10-45 s to send this much, so the page starts from this file and asks USGS only for newer readings.
Rewritten at most once every 20 h to keep the repository small. On any failure the existing file is left alone.
Format: {"at": epoch ms, "S": {"site:param": [t0 (epoch minutes), [minutes since previous reading...], [values...]]}}
"""
import datetime, json, pathlib, sys, time, urllib.request
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "usgs.json"
DAYS, MIN_AGE_H = 31, 20

if OUT.exists() and "--force" not in sys.argv:
    age = time.time() - json.loads(OUT.read_text())["at"] / 1000
    if age < MIN_AGE_H * 3600:
        print(f"snapshot is {age / 3600:.1f} h old, keeping it"); raise SystemExit
river = json.loads((ROOT / "rivers" / "chattahoochee.json").read_text())
s = river["sites"]
# The same requests as fetchUSGS() in js/ui-full.js
REQ = [([s["dam"]], "00060"), ([s["med"]], "00060,00065,63680,99407,00010,00045"),
       ([s["atl"]], "00060,00065,63680,99407,00010"), ([s["buf"], s["pow"]], "63680"),
       ([s["settles"], s["ros"], s["mfd"]], "00060"), ([x for x in river["rainSites"] if x != s["med"]], "00045")]
at, S = int(time.time() * 1000), {}
for sites, params in REQ:
    url = ("https://waterservices.usgs.gov/nwis/iv/?format=json&siteStatus=all"
           f"&period=P{DAYS}D&sites={','.join(sites)}&parameterCd={params}")
    for attempt in range(3):
        try:
            series = json.loads(urllib.request.urlopen(url, timeout=90).read())["value"]["timeSeries"]; break
        except Exception as e:
            if attempt == 2: raise SystemExit(f"USGS request failed, keeping the old snapshot: {e}")
            time.sleep(5)
    for ts in series:
        blk = next((b["value"] for b in ts["values"] if b["value"]), None)
        if not blk: continue
        pts = [(int(datetime.datetime.fromisoformat(v["dateTime"]).timestamp() // 60), float(v["value"]))
               for v in blk if v["value"] != "-999999"]
        if not pts: continue
        t = [p[0] for p in pts]
        S[f'{ts["sourceInfo"]["siteCode"][0]["value"]}:{ts["variable"]["variableCode"][0]["value"]}'] = [
            t[0], [0] + [b - a for a, b in zip(t, t[1:])], [int(v) if v == int(v) else v for _, v in pts]]
need = [f'{s["dam"]}:00060', f'{s["med"]}:00065', f'{s["med"]}:63680']
if any(k not in S for k in need): raise SystemExit("key gauges missing from USGS answer, keeping the old snapshot")
OUT.write_text(json.dumps({"at": at, "S": S}, separators=(",", ":")))
print(len(S), "series,", OUT.stat().st_size, "bytes")
