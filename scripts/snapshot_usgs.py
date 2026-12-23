"""Save recent USGS readings for the Chattahoochee page, at most once every 20 h.

data/usgs.json: the last 5 full days plus today. A first visit starts from this file and asks USGS only for newer readings.
  {"at": epoch ms, "S": {"site:param": [t0 (epoch minutes), [minutes since previous reading...], [values...]]}}
data/baselines.json: the river's normal low-water stage and clear-water turbidity, worked out from 14 days so one
  storm can't skew them and phones don't have to load that much. {"at": ms, "days": 14, "stage": {site: ft}, "clean": {site: FNU}}
On any failure the existing files are left alone.
"""
import collections, csv, datetime, io, json, math, pathlib, sys, time, urllib.parse, urllib.request
from zoneinfo import ZoneInfo
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT, LOWS = ROOT / "data" / "usgs.json", ROOT / "data" / "baselines.json"
DAYS, BASE_DAYS, MIN_AGE_H, LIMIT = 5, 14, 20, 50000
TZ = ZoneInfo("America/New_York")

if OUT.exists() and LOWS.exists() and "--force" not in sys.argv:
    age = time.time() - json.loads(OUT.read_text())["at"] / 1000
    if age < MIN_AGE_H * 3600:
        print(f"snapshot is {age / 3600:.1f} h old, keeping it"); raise SystemExit
river = json.loads((ROOT / "rivers" / "chattahoochee.json").read_text())
s = river["sites"]
# The same series as USGS_GROUPS in js/ui-full.js
GROUPS = [([s["dam"]], "00060"), ([s["med"]], "00060,00065,63680,99407,00010,00045"),
          ([s["atl"]], "00060,00065,63680,99407,00010"), ([s["buf"], s["pow"]], "63680"),
          ([s["settles"], s["ros"], s["mfd"]], "00060"), ([x for x in river["rainSites"] if x != s["med"]], "00045")]

def pull(groups, since):
    """{"site:param": [(epoch minutes, value)...]}; same rules as usgsNew() in js/core.js"""
    want = {f"{a}:{p}" for sites, ps in groups for a in sites for p in ps.split(",")}
    q = dict(f="csv", skipGeometry="true", properties="monitoring_location_id,parameter_code,time,value", limit=LIMIT,
             monitoring_location_id=",".join(sorted({"USGS-" + k.split(":")[0] for k in want})),
             parameter_code=",".join(sorted({k.split(":")[1] for k in want})),
             time=since.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") + "/..")
    url = "https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items?" + urllib.parse.urlencode(q, safe=",:/")
    for attempt in range(3):
        try:
            rows = list(csv.DictReader(io.StringIO(urllib.request.urlopen(url, timeout=60).read().decode()))); break
        except Exception as e:
            if attempt == 2: raise SystemExit(f"USGS request failed, keeping the old files: {e}")
            time.sleep(5)
    if not rows or len(rows) >= LIMIT: raise SystemExit(f"unexpected USGS answer ({len(rows)} rows), keeping the old files")
    by = collections.defaultdict(lambda: collections.defaultdict(list))
    for r in rows:
        k = r["monitoring_location_id"].replace("USGS-", "") + ":" + r["parameter_code"]
        if k not in want or r["value"] in ("", "-999999"): continue
        by[k][int(datetime.datetime.fromisoformat(r["time"]).timestamp() // 60)].append(float(r["value"]))
    # E. coli comes with two pairs of bounds around the estimate: the middle value is the estimate
    return {k: [(t, sorted(v)[len(v) // 2]) for t, v in sorted(m.items()) if len(v) % 2] for k, m in by.items()}

pct = lambda a, p: sorted(a)[math.floor((len(a) - 1) * p)]
def clean(pts):
    """Low end of the daily lows, as cleanTurb() in js/engine-full.js"""
    day = collections.defaultdict(list)
    for t, v in pts: day[datetime.datetime.fromtimestamp(t * 60, TZ).date()].append(v)
    mins = [min(v) for v in day.values() if len(v) >= 24]
    return pct(mins, 0.2) if len(mins) >= 3 else None

at, now = int(time.time() * 1000), datetime.datetime.now(TZ)
start = (now - datetime.timedelta(days=DAYS)).replace(hour=0, minute=0, second=0, microsecond=0)
S = pull(GROUPS, start)
need = [f'{s["dam"]}:00060', f'{s["med"]}:00065', f'{s["med"]}:63680']
if any(not S.get(k) for k in need): raise SystemExit("key gauges missing from USGS answer, keeping the old files")
B = pull([([s["med"], s["atl"]], "00065"), ([g["site"] for g in river["turbGauges"]], "63680")], now - datetime.timedelta(days=BASE_DAYS))
stage = {k[:-6]: pct([v for _, v in p], 0.1) for k, p in B.items() if k.endswith(":00065") and len(p) >= 300}
cl = {k[:-6]: clean(p) for k, p in B.items() if k.endswith(":63680")}
num = lambda v: int(v) if v == int(v) else v
pack = lambda p: [p[0][0], [0] + [b[0] - a[0] for a, b in zip(p, p[1:])], [num(v) for _, v in p]]
OUT.write_text(json.dumps({"at": at, "S": {k: pack(p) for k, p in S.items() if p}}, separators=(",", ":")))
LOWS.write_text(json.dumps({"at": at, "days": BASE_DAYS, "stage": stage, "clean": {k: v for k, v in cl.items() if v is not None}}))
print(len(S), "series,", OUT.stat().st_size, "bytes;", LOWS.read_text())
