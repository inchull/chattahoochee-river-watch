"""Render each lite river page in headless Chrome with frozen inputs (tests/fixtures/lite) and check what it shows:
fresh data, a stale schedule file, a missing one, a viewer in another time zone, and the arrival-time maths.
    /usr/bin/python3 -I tests/check_lite.py"""
import os, re, sys, json, html, tempfile, threading, subprocess, functools, pathlib, http.server, urllib.parse
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
import serve
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
NOW = json.loads((ROOT / "tests/fixtures/lite/map.json").read_text())["now"]
Z = lambda s: int(__import__("datetime").datetime.strptime(s, "%Y-%m-%dT%H:%MZ").replace(tzinfo=__import__("datetime").timezone.utc).timestamp() * 1000)
acc = lambda slug, a, mode="wade": {f"hw:{slug}": {"access": a, "mode": mode}}
CASES = [
 # name, page, query, TZ, must contain, must not contain
 ("sh-fresh", "south-holston", dict(ls=acc("south-holston", "big-springs-rd")), "America/New_York",
  ["Big Springs Rd", "Last checked 5:19 PM ET", "1 generator", "Spawning closure", "Local estimate", "TWRA rules", "800-238-2264"],
  ["Couldn’t load", "may be out of date", "NaN", "undefined", "Invalid"]),
 ("sh-arrival-high", "south-holston", dict(now=Z("2026-12-04T15:15Z"), ls=acc("south-holston", "big-springs-rd")), "America/New_York",
  ["10:00 AM Release water at Big Springs Rd", "Release water: high and fast here", "Back down here about 2:00 PM"], ["NaN", "undefined"]),
 ("sh-arrival-pacific-viewer", "south-holston", dict(now=Z("2026-12-04T15:15Z"), ls=acc("south-holston", "big-springs-rd")), "America/Los_Angeles",
  ["10:00 AM Release water at Big Springs Rd", "Times are Eastern time"], ["7:00 AM Release water"]),
 ("sh-rising", "south-holston", dict(now=Z("2026-12-04T14:45Z"), ls=acc("south-holston", "big-springs-rd")), "America/New_York",
  ["Release water arriving here", "Get out of the river"], []),
 ("sh-low-after-recession", "south-holston", dict(now=Z("2026-12-04T20:45Z"), ls=acc("south-holston", "big-springs-rd")), "America/New_York",
  ["Low, normal water here"], ["Dropping after a release here"]),
 ("sh-falling", "south-holston", dict(now=Z("2026-12-04T19:15Z"), ls=acc("south-holston", "big-springs-rd")), "America/New_York",
  ["Dropping after a release here"], []),
 ("sh-stale", "south-holston", dict(now=Z("2026-12-04T15:15Z")), "America/New_York",
  ["South Holston Dam schedule: Last checked Thu 5:19 PM ET.", "may be out of date"], []),
 ("sh-missing", "south-holston", dict(miss="data/dams/tva-SHDT1.json"), "America/New_York",
  ["Couldn’t load the South Holston Dam schedule", "Release schedule unavailable", "800-238-2264"], ["NaN", "undefined"]),
 ("watauga-fresh", "watauga", dict(), "America/New_York",
  ["Wilbur will be spilling 240 cfs", "Elizabethton flow", "Quality Zone", "Wilbur Dam"], ["NaN", "undefined", "Couldn’t"]),
 ("toccoa-fresh", "toccoa", dict(ls=acc("toccoa", "curtis-switch")), "America/New_York",
  ["Copperhill (Ocoee) water temp", "Curtis Switch", "Georgia DNR rules"], ["NaN", "undefined", "Couldn’t"]),
 ("toccoa-missing", "toccoa", dict(miss="data/dams/tva-BRDG1.json"), "America/New_York",
  ["Couldn’t load the Blue Ridge Dam schedule", "Copperhill (Ocoee) flow"], ["NaN", "undefined"]),
 # Duke's own arrival page for 12/04 (both forks from 5:00 AM): Webster 11:16 AM; Dillsboro 12:54 PM (the launch park
 # is 0.2 mi below Duke's Dillsboro point, so about 3 min later)
 ("tuck-webster", "tuckasegee", dict(now=Z("2026-12-04T13:00Z"), ls=acc("tuckasegee", "webster-sr-116-bridge")), "America/New_York",
  ["11:16 AM Release water at Webster", "Barker’s Creek turbidity", "Delayed Harvest", "W +7 h 41 min"], ["NaN", "undefined"]),
 ("tuck-dillsboro", "tuckasegee", dict(now=Z("2026-12-04T13:00Z"), ls=acc("tuckasegee", "dillsboro-launch-park")), "America/New_York",
  ["12:57 PM Release water at Dillsboro launch park"], ["NaN", "undefined"]),
 ("tuck-west-only-raised", "tuckasegee", dict(now=Z("2026-12-05T18:00Z"), ls=acc("tuckasegee", "webster-sr-116-bridge")), "America/New_York",
  ["Raised by a West Fork release"], []),
 ("tuck-one-fork-missing", "tuckasegee", dict(miss="data/dams/duke-east-fork.json"), "America/New_York",
  ["Couldn’t load the East Fork (Cedar Cliff) schedule", "Release schedule unavailable"], ["NaN", "undefined"]),
]
def render(port, page, q, tz):
    q = {"fx": "lite", **{k: (json.dumps(v) if isinstance(v, dict) else str(v)) for k, v in q.items()}}
    url = f"http://127.0.0.1:{port}/__h/{page}/index.html?{urllib.parse.urlencode(q)}"
    with tempfile.TemporaryDirectory() as prof:
        out = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", f"--user-data-dir={prof}",
                              "--virtual-time-budget=20000", "--window-size=420,900", "--dump-dom", url],
                             capture_output=True, text=True, timeout=120, env={**os.environ, "TZ": tz})
    dom = out.stdout
    errs = re.search(r'<html[^>]*data-errors="([^"]*)"', dom)
    body = re.sub(r"<svg.*?</svg>", " ", dom, flags=re.S); body = re.sub(r"<(script|style)\b.*?</\1>", " ", body, flags=re.S)
    text = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", body)))
    return text, (html.unescape(errs.group(1)) if errs else "")
def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.H, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    bad = 0
    for name, page, q, tz, want, avoid in CASES:
        text, errs = render(srv.server_address[1], page, q, tz)
        miss = [w for w in want if w not in text]; hit = [a for a in avoid if a in text]
        ok = not miss and not hit and not errs
        bad += not ok
        print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"\n   missing: {miss}\n   unexpected: {hit}\n   page errors: {errs}"))
        if "-v" in sys.argv or not ok: print("   text:", text[:1500])
    print("ALL PASS" if not bad else f"{bad} FAILED"); sys.exit(1 if bad else 0)
if __name__ == "__main__":
    main()
