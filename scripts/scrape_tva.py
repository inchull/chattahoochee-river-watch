"""Scrape TVA generation schedules, observed discharge and lake messages for every TVA dam named
in rivers/*.json (schedule.type == "tva") into data/dams/tva-<LocationID>.json.

TVA RestApi quirks (see plans/expansion-plan.md 2.1): it needs Accept: application/json or it
returns an HTML debug page with status 200; an empty array means a bad or retired location code,
not "no releases"; times are text ranges with a zone suffix ("Noon - 5 PM EST", "9 PM - Midnight EST");
Generators is "0", "1" or "2 or more"; numbers carry thousands separators.
    python3 -I scripts/scrape_tva.py [--fixtures DIR]   # DIR: also save raw responses there
"""
import re, sys, json, time, pathlib, datetime, urllib.request
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from lib import schedule as S

BASE = "https://www.tva.com/RestApi/"
ZONES = {"EST": -5, "EDT": -4, "CST": -6, "CDT": -5}

def parse_clock(s):
    """'6 AM' / '11:30 PM' / 'Noon' / 'Midnight' -> minutes after midnight (Midnight -> 0)."""
    s = s.strip().upper()
    if s == "NOON": return 12 * 60
    if s == "MIDNIGHT": return 0
    m = re.fullmatch(r"(\d{1,2})(?::(\d\d))?\s*([AP])\.?M\.?", s)
    if not m: raise ValueError(f"bad TVA time {s!r}")
    h, mi = int(m.group(1)) % 12, int(m.group(2) or 0)
    return (h + (12 if m.group(3) == "P" else 0)) * 60 + mi

def split_zone(text, tz_default):
    m = re.search(r"\s+([ECMP][SD]T)\s*$", text.strip())
    if m: return text.strip()[:m.start()], datetime.timezone(datetime.timedelta(hours=ZONES[m.group(1)]))
    return text.strip(), tz_default

def parse_day(day):
    return datetime.datetime.strptime(day.strip(), "%m/%d/%Y").date()

def parse_generators(g):
    m = re.match(r"\s*(\d+)", str(g))
    if not m: raise ValueError(f"bad Generators {g!r}")
    return int(m.group(1))

def num(s):
    s = str(s).replace(",", "").strip()
    return float(s) if s not in ("", "-", "N/A") else None

def parse_releases(rows, tz_default):
    """generation-releases JSON -> normalised blocks (UTC)."""
    if not isinstance(rows, list) or not rows:
        raise ValueError("empty generation-releases (TVA returns [] for a bad location code)")
    blocks = []
    for r in rows:
        rng, tz = split_zone(r["Time"], tz_default)
        a, b = [x.strip() for x in rng.split("-", 1)]
        d = parse_day(r["Day"])
        m0, m1 = parse_clock(a), parse_clock(b)
        start = datetime.datetime.combine(d, datetime.time()) + datetime.timedelta(minutes=m0)
        end = datetime.datetime.combine(d, datetime.time()) + datetime.timedelta(minutes=m1)
        if end <= start: end += datetime.timedelta(days=1)   # "... - Midnight", or a range crossing midnight
        start, end = start.replace(tzinfo=tz), end.replace(tzinfo=tz)
        blocks.append({"start": S.utc(start), "end": S.utc(end), "value": parse_generators(r["Generators"]), "raw": r["Generators"]})
    return sorted(blocks, key=lambda b: b["start"])

def parse_observed(rows, tz_default):
    """observed-data JSON -> [{t (UTC, end of the averaged hour), cfs, tailwaterFt}]."""
    out = []
    for r in rows or []:
        clock, tz = split_zone(r["Time"], tz_default)
        t = datetime.datetime.combine(parse_day(r["Day"]), datetime.time()) + datetime.timedelta(minutes=parse_clock(clock))
        out.append({"t": S.utc(t.replace(tzinfo=tz)), "cfs": num(r.get("AverageHourlyDischarge")), "tailwaterFt": num(r.get("TailwaterElevation"))})
    return out

def parse_message(rows):
    if not isinstance(rows, list): raise ValueError("lake-messages: not a list")
    return " ".join(" ".join((r.get("Message") or "").split()) for r in rows if r.get("Message")).strip()

def get(path, fixtures=None):
    req = urllib.request.Request(BASE + path, headers={"Accept": "application/json", "User-Agent": S.UA})
    with urllib.request.urlopen(req, timeout=40) as r:
        body = r.read().decode("utf-8", "ignore")
        ctype = r.headers.get("Content-Type", "")
    if fixtures:
        (fixtures / (path.replace("/", "_") + ".json")).write_text(body)
    if "json" not in ctype or body.lstrip()[:1] not in "[{":
        raise ValueError(f"{path}: not JSON ({ctype}); TVA or Cloudflare sent a page instead")
    time.sleep(1)
    return json.loads(body)

def main():
    fx = None
    if "--fixtures" in sys.argv:
        fx = pathlib.Path(sys.argv[sys.argv.index("--fixtures") + 1]); fx.mkdir(parents=True, exist_ok=True)
    from zoneinfo import ZoneInfo
    failed = 0
    for dam_id, d in S.dams_for("tva").items():
        loc = d["schedule"]["location"]
        tz = ZoneInfo(d["tz"])
        try:
            blocks = parse_releases(get(f"generation-releases/{loc}", fx), tz)
            try: observed = parse_observed(get(f"observed-data-48-hours/{loc}", fx), tz)
            except Exception as e: observed = []; print(dam_id, "observed failed:", e)
            try: message = parse_message(get(f"lake-messages/{loc}", fx))
            except Exception as e: message = None; print(dam_id, "message failed:", e)
            new = {"source": BASE + f"generation-releases/{loc}", "tz": d["tz"], "valueKind": "generators", "blocks": blocks, "observed": observed}
            if message is not None: new["message"] = message
            out = S.write_dam(dam_id, new)
            S.record_status(dam_id, True, counts={"blocks": len(blocks), "observed": len(observed)})
            print(dam_id, "ok:", len(blocks), "blocks through", out["horizon"], "| observed", len(observed), "| message:", repr(out.get("message", "")))
        except Exception as e:
            failed += 1
            S.record_status(dam_id, False, f"{type(e).__name__}: {e}")
            print(dam_id, "FAILED:", e)
    sys.exit(1 if failed else 0)

if __name__ == "__main__":
    main()
