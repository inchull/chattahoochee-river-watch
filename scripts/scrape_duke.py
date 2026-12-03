"""Scrape Duke Energy hydro release schedules for every Duke dam named in rivers/*.json
(schedule.type == "duke", schedule.river = Duke's riverName) into data/dams/duke-<slug>.json.

Source: https://api.hydro-derived.duke-energy.app/rivers/active-run (JSON, no auth, no CORS; the page
https://lakes.duke-energy.com/index.html#/flowreleases/2 reads it). Three-day horizon, local Eastern
times "12/03/2026 05:00:00 AM"; a day with nothing scheduled is a row reading "12/05/26 No Flow Release";
an end of "11:59:00 PM" means midnight. Each published day is stored as blocks covering the whole day
(value 1 = release, 0 = no release), so a gap in the file always means "not published".
Duke's own arrival times (rivers/flow-arrivals) are saved alongside for checking the config offsets.
    python3 -I scripts/scrape_duke.py [--fixtures DIR]
"""
import re, sys, json, time, pathlib, datetime, urllib.request
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from lib import schedule as S

API = "https://api.hydro-derived.duke-energy.app/rivers/"
PAGE = "https://lakes.duke-energy.com/index.html#/flowreleases/2"

def parse_dt(s, tz):
    dt = datetime.datetime.strptime(s.strip(), "%m/%d/%Y %I:%M:%S %p")
    if dt.time() == datetime.time(23, 59): dt += datetime.timedelta(minutes=1)
    return dt.replace(tzinfo=tz)

def parse_river(rel_rows, tz):
    """Releases for one riverName -> whole-day blocks (UTC). Raises if nothing usable."""
    days, rel = set(), []
    for r in rel_rows:
        s = r.get("StartDateTime", "")
        m = re.match(r"\s*(\d{1,2})/(\d{1,2})/(\d{2,4})\s+No Flow Release", s, re.I)
        if m:
            y = int(m.group(3)); y += 2000 if y < 100 else 0
            days.add(datetime.date(y, int(m.group(1)), int(m.group(2)))); continue
        a, b = parse_dt(s, tz), parse_dt(r["EndDateTime"], tz)
        if b <= a: raise ValueError(f"release ends before it starts: {r}")
        rel.append((a, b, r.get("Units") or ""))
        days.add(a.date())
    if not days: raise ValueError("no releases or no-flow days listed")
    blocks = []
    for d in sorted(days):
        t0 = datetime.datetime.combine(d, datetime.time(), tz)
        t1 = datetime.datetime.combine(d + datetime.timedelta(days=1), datetime.time(), tz)
        cur = t0
        for a, b, u in sorted(x for x in rel if x[0].date() == d):
            if a > cur: blocks.append({"start": S.utc(cur), "end": S.utc(a), "value": 0, "raw": "no release"})
            blocks.append({"start": S.utc(a), "end": S.utc(b), "value": 1, "raw": u or "release"})
            cur = max(cur, b)
        if cur < t1: blocks.append({"start": S.utc(cur), "end": S.utc(t1), "value": 0, "raw": "no release"})
    return blocks

def parse_arrivals(basins, tz):
    """flow-arrivals JSON -> [{group, location, arrive, recede}] (UTC) for every basin."""
    out = []
    for b in basins or []:
        for d in b.get("Dams", []):
            for x in d.get("FlowArrivalRecessions", []):
                p = lambda s: S.utc(datetime.datetime.fromisoformat(s).replace(tzinfo=tz))
                out.append({"basin": b.get("RiverBasinName"), "group": d.get("DamName"), "location": x.get("MileMarkerName"),
                            "arrive": p(x["Arrival"]), "recede": p(x["Recedes"])})
    return out

def get(path, fixtures=None):
    req = urllib.request.Request(API + path, headers={"Accept": "application/json", "User-Agent": S.UA})
    body = urllib.request.urlopen(req, timeout=40).read().decode("utf-8", "ignore")
    if fixtures: (fixtures / f"duke-{path}.json").write_text(body)
    time.sleep(1)
    return json.loads(body)

def main():
    fx = None
    if "--fixtures" in sys.argv:
        fx = pathlib.Path(sys.argv[sys.argv.index("--fixtures") + 1]); fx.mkdir(parents=True, exist_ok=True)
    from zoneinfo import ZoneInfo
    dams = S.dams_for("duke")
    failed = 0
    try:
        runs = {r["riverName"]: r.get("Releases", []) for r in get("active-run", fx)}
    except Exception as e:
        for dam_id in dams: S.record_status(dam_id, False, f"active-run: {type(e).__name__}: {e}")
        print("active-run FAILED:", e); sys.exit(1)
    for dam_id, d in dams.items():
        tz = ZoneInfo(d["tz"])
        try:
            name = d["schedule"]["river"]
            if name not in runs: raise ValueError(f"{name!r} missing from active-run")
            blocks = parse_river(runs[name], tz)
            out = S.write_dam(dam_id, {"source": API + "active-run", "page": PAGE, "tz": d["tz"], "valueKind": "onoff", "blocks": blocks, "observed": []})
            S.record_status(dam_id, True, counts={"blocks": len(blocks)})
            print(dam_id, "ok:", sum(b["value"] for b in blocks), "releases, published through", out["horizon"])
        except Exception as e:
            failed += 1; S.record_status(dam_id, False, f"{type(e).__name__}: {e}"); print(dam_id, "FAILED:", e)
    try:
        arr = [a for a in parse_arrivals(get("flow-arrivals", fx), ZoneInfo("America/New_York")) if a["basin"] == "Nantahala"]
        if arr:
            (S.DAMS / "duke-tuckasegee-arrivals.json").write_text(json.dumps({"source": API + "flow-arrivals", "updated": S.utc(S.now_utc()), "arrivals": arr}, separators=(",", ":")))
            print("arrivals ok:", len(arr))
    except Exception as e:
        print("flow-arrivals failed (not fatal):", e)
    sys.exit(1 if failed else 0)

if __name__ == "__main__":
    main()
