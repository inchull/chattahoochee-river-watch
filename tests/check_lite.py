"""Render each lite river page in headless Chrome with frozen inputs (tests/fixtures/lite) and check what it shows:
fresh data, a stale schedule file, a missing one, a viewer in another time zone, the arrival-time maths, and the release map.
Checks are on the page text (SVG left out); a check starting "dom:" is a substring of the raw DOM, "re:" a regex on it.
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
 # Fish at offers times earlier today (10:15 AM now), not only the ones still to come
 ("sh-past-times-pickable", "south-holston", dict(now=Z("2026-12-04T15:15Z"), ls=acc("south-holston", "big-springs-rd")), "America/New_York",
  ["Pick any time back to", 'dom:<option value="360">6:00 AM</option>', 'dom:<option value="1020">5:00 PM</option>'], ["NaN", "undefined"]),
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
 # Release water map (river mile down, time of day across)
 ("sh-map-fresh", "south-holston", dict(now=Z("2026-12-04T15:15Z"), ls=acc("south-holston", "big-springs-rd")), "America/New_York",
  ["Release water on the river today", "Fri, Dec 4, 6:56 AM to 5:44 PM ET", "local estimate from published", "not measured",
   "Maybe release water: sources disagree", "Why the striped band", "Middle Tennessee Fly Fishers", "Spawning closure",
   'dom:data-day="2026-12-04"', 'dom:data-s="high"', 'dom:data-s="rising"', 'dom:data-s="low"', 'dom:class="mapNow" data-t="10:15 AM"',
   'dom:class="ramp">Big Springs Rd<', 'dom:▼ South Holston Dam', "dom:>10am</text>"],
  ["NaN", "undefined", 'dom:data-s="unknown"', "Raised (West Fork only)", "dom:Confluence"]),
 # The uncertain band: between the earliest (2 h) and latest (6 h) published arrival at Bluff City, i.e. on the bottom rows
 ("sh-map-uncertain-band", "south-holston", dict(now=Z("2026-12-04T15:15Z")), "America/New_York",
  ['re:<g data-band="main">.*data-s="uncertain".*</g>', 'dom:id="mUnc"'], []),
 ("sh-map-pacific-viewer", "south-holston", dict(now=Z("2026-12-04T15:15Z"), ls=acc("south-holston", "big-springs-rd")), "America/Los_Angeles",
  ["Release water on the river today", "Fri, Dec 4, 6:56 AM to 5:44 PM ET", 'dom:data-day="2026-12-04"', 'dom:class="mapNow" data-t="10:15 AM"', "dom:>10am</text>"],
  ["dom:>7am</text>", "NaN"]),
 # Past TVA's posted horizon (1 AM ET Dec 5): the whole day is "not posted yet", nothing is guessed
 ("sh-map-beyond-horizon", "south-holston", dict(now=Z("2026-12-05T12:00Z")), "America/New_York",
  ["Release water on the river today", "Sat, Dec 5", "Not posted yet", 'dom:data-day="2026-12-05"', 'dom:data-s="unknown"'],
  ['dom:data-s="high"', 'dom:data-s="low"', 'dom:data-s="rising"', "NaN"]),
 ("watauga-map", "watauga", dict(now=Z("2026-12-04T15:15Z")), "America/New_York",
  ["Release water on the river today", "local estimate", "dom:▼ Wilbur Dam", 'dom:data-s="low"', "dom:>Sycamore Shoals<", "Quality Zone"],
  ["Why the striped band", 'dom:data-s="uncertain"', "NaN"]),
 ("toccoa-map", "toccoa", dict(now=Z("2026-12-04T15:15Z")), "America/New_York",
  ["Release water on the river today", "dom:▼ Blue Ridge Dam", "dom:>McCaysville<", 'dom:data-s="low"'], ['dom:data-s="uncertain"', "NaN"]),
 # Tuckasegee, West Fork alone (Dec 5): raised on the West Fork branch and the main stem, nothing on the East Fork branch
 ("tuck-map-west-only", "tuckasegee", dict(now=Z("2026-12-05T18:00Z"), ls=acc("tuckasegee", "webster-sr-116-bridge")), "America/New_York",
  ["Release water on the river today", "Raised (West Fork only)", "Above the confluence each fork carries only its own dam’s water", "Duke Energy’s published arrival table",
   "dom:>West Fork</text>", "dom:>East Fork</text>", "dom:Confluence (mile 0)", 're:<g data-band="west">[^/]*?data-s="raised"', 're:<g data-band="main">(?:(?!</g>).)*data-s="raised"'],
  ['re:<g data-band="east">(?:(?!</g>).)*data-s="(raised|high|rising)"', 'dom:data-s="uncertain"', "Why the striped band", "NaN"]),
 # Both forks (Dec 4): high on the main stem and on the East Fork branch, raised on the West Fork branch
 ("tuck-map-both", "tuckasegee", dict(now=Z("2026-12-04T13:00Z")), "America/New_York",
  ['re:<g data-band="east">(?:(?!</g>).)*data-s="high"', 're:<g data-band="west">(?:(?!</g>).)*data-s="raised"', 're:<g data-band="main">(?:(?!</g>).)*data-s="high"'],
  ['re:<g data-band="west">(?:(?!</g>).)*data-s="high"', "NaN"]),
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
    return text, (html.unescape(errs.group(1)) if errs else ""), dom
def has(text, dom, w):
    if w.startswith("dom:"): return w[4:] in dom
    if w.startswith("re:"): return re.search(w[3:], dom, re.S) is not None
    return w in text
def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.H, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    bad = 0
    for name, page, q, tz, want, avoid in CASES:
        text, errs, dom = render(srv.server_address[1], page, q, tz)
        miss = [w for w in want if not has(text, dom, w)]; hit = [a for a in avoid if has(text, dom, a)]
        ok = not miss and not hit and not errs
        bad += not ok
        print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"\n   missing: {miss}\n   unexpected: {hit}\n   page errors: {errs}"))
        if "-v" in sys.argv or not ok: print("   text:", text[:1500])
    print("ALL PASS" if not bad else f"{bad} FAILED"); sys.exit(1 if bad else 0)
if __name__ == "__main__":
    main()
