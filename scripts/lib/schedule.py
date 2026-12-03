"""Shared helpers for the normalised dam schedule files (data/dams/<dam-id>.json).

File format (all instants UTC, ISO 8601 with Z):
  {"dam": "tva-SHDT1", "source": "<url>", "updated": "<last successful fetch>", "tz": "America/New_York",
   "valueKind": "generators" | "onoff", "blocks": [{"start", "end", "value", "raw"}],
   "observed": [{"t", "cfs", "tailwaterFt"}], "message": "", "horizon": "<end of last block>"}
Blocks cover every hour the operator has published, including value 0 ("off") blocks, so a gap means
"not published", not "no release". Rolling 45 days. A failed or empty fetch never overwrites good data;
it is recorded in data/status.json instead.
"""
import json, pathlib, datetime
ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
DAMS = ROOT / "data" / "dams"
STATUS = ROOT / "data" / "status.json"
RIVERS = ROOT / "rivers"
KEEP_DAYS = 45
UA = "Mozilla/5.0 (river-watch schedule reader)"

def utc(dt):
    return dt.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")

def parse_utc(s):
    return datetime.datetime.strptime(s, "%Y-%m-%dT%H:%MZ").replace(tzinfo=datetime.timezone.utc)

def now_utc():
    return datetime.datetime.now(datetime.timezone.utc)

def dams_for(operator):
    """Every dam of this schedule type named in rivers/*.json: {dam_id: dam_config}."""
    out = {}
    for f in sorted(RIVERS.glob("*.json")):
        if f.name == "index.json": continue
        cfg = json.loads(f.read_text())
        for d in cfg.get("dams", []):
            if d.get("schedule", {}).get("type") == operator:
                out[d["id"]] = {**d, "tz": cfg.get("tz", "America/New_York")}
    return out

def merge(old, new):
    """Merge a fresh fetch into the stored file. New blocks replace stored ones in the span they cover."""
    if not new.get("blocks"):
        raise ValueError("refusing to write: no schedule blocks")
    lo, hi = min(b["start"] for b in new["blocks"]), max(b["end"] for b in new["blocks"])
    keep = [b for b in (old or {}).get("blocks", []) if b["end"] <= lo or b["start"] >= hi]
    blocks = sorted(keep + new["blocks"], key=lambda b: b["start"])
    obs = {o["t"]: o for o in (old or {}).get("observed", [])}
    for o in new.get("observed", []): obs[o["t"]] = o
    cut = utc(now_utc() - datetime.timedelta(days=KEEP_DAYS))
    out = {**(old or {}), **{k: v for k, v in new.items() if k not in ("blocks", "observed")}}
    out["blocks"] = [b for b in blocks if b["end"] >= cut]
    out["observed"] = [obs[k] for k in sorted(obs) if k >= cut]
    out["horizon"] = max(b["end"] for b in out["blocks"])
    out["updated"] = utc(now_utc())
    return out

def write_dam(dam_id, new):
    DAMS.mkdir(parents=True, exist_ok=True)
    f = DAMS / f"{dam_id}.json"
    old = json.loads(f.read_text()) if f.exists() else None
    out = merge(old, {"dam": dam_id, **new})
    f.write_text(json.dumps(out, separators=(",", ":")))
    return out

def record_status(dam_id, ok, detail="", counts=None):
    st = json.loads(STATUS.read_text()) if STATUS.exists() else {}
    e = st.get(dam_id, {})
    t = utc(now_utc())
    if ok:
        e.update(lastSuccess=t, counts=counts or {})
        e.pop("lastError", None); e.pop("lastErrorAt", None)
    else:
        e.update(lastError=str(detail)[:300], lastErrorAt=t)
    st[dam_id] = e
    STATUS.parent.mkdir(parents=True, exist_ok=True)
    STATUS.write_text(json.dumps(st, indent=1, sort_keys=True))
