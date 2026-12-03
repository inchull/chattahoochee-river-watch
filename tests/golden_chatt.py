"""Golden test for the Chattahoochee page (index.html).

Renders the page in headless Chrome with a frozen clock and saved inputs (tests/fixtures/chatt/,
captured by tests/capture_chatt.py) for several trip settings, and compares the rendered <main>
(text, tables and SVG) with tests/golden/chatt/*.html.
    /usr/bin/python3 -I tests/golden_chatt.py           # compare (exit 1 on any difference)
    /usr/bin/python3 -I tests/golden_chatt.py --record  # (re)write the golden files
The small river menu (between <!-- river-menu --> markers) is reported separately, not diffed.
"""
import os, re, gzip, sys, json, difflib, tempfile, threading, subprocess, functools, pathlib, http.server, urllib.parse
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
import serve
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
GOLD = ROOT / "tests" / "golden" / "chatt"
NOW = json.loads((ROOT / "tests/fixtures/chatt/map.json").read_text())["now"]
T = lambda **k: json.dumps({"boat": "prop", "motor": 45, "float": 3.25, "launch": "medlock", "take": None, "v": 2, **k})
SCEN = {
    "default": dict(),
    "prop-medlock": dict(trip=T()),
    "wade-settles": dict(trip=T(boat="wade", motor=0, float=4, launch="settles")),
    "drift-dam": dict(trip=T(boat="drift", motor=0, float=0, launch="dam")),
    "jet-jones": dict(trip=T(boat="jet", motor=20, float=3.67, launch="jones")),
    "prop-dam": dict(trip=T(launch="dam", motor=45, float=3.25)),
    "prop-powers-lower": dict(trip=T(launch="powers")),
    "wade-mfpark-lower": dict(trip=T(boat="wade", motor=0, float=4, launch="mfpark")),
    "drift-page": dict(hash="#drift", trip=T(launch="abbotts")),
    "prop-medlock-6am": dict(trip=T(), now=NOW - (NOW % 86400000) + 11 * 3600000),   # 06:00 EST
    "wade-abbotts-night": dict(trip=T(boat="wade", motor=0, float=4, launch="abbotts"), now=NOW - (NOW % 86400000) + 3 * 3600000),
}
MENU = re.compile(r"<!-- river-menu -->.*?<!-- /river-menu -->", re.S)

def render(port, s):
    q = {"fx": "chatt"}
    if "trip" in s: q["trip"] = s["trip"]
    if "now" in s: q["now"] = str(s["now"])
    url = f"http://127.0.0.1:{port}/__h/index.html?{urllib.parse.urlencode(q)}{s.get('hash', '')}"
    with tempfile.TemporaryDirectory() as prof:
        out = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", f"--user-data-dir={prof}",
                              "--virtual-time-budget=20000", "--window-size=420,900", "--dump-dom", url],
                             capture_output=True, text=True, timeout=120, env={**os.environ, "TZ": "America/New_York"})
    dom = out.stdout
    m = re.search(r"<main>.*</main>", dom, re.S)
    if not m: raise SystemExit("no <main> rendered:\n" + dom[:2000] + out.stderr[-2000:])
    body = m.group(0)
    menus = MENU.findall(body)
    return MENU.sub("<!-- river-menu (excluded) -->", body), menus

def main():
    record = "--record" in sys.argv
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.H, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    GOLD.mkdir(parents=True, exist_ok=True)
    bad = 0
    for name, s in SCEN.items():
        html, menus = render(port, s)
        f = GOLD / f"{name}.html.gz"
        if record:
            f.write_bytes(gzip.compress(html.encode(), mtime=0)); print("recorded", name, len(html), "bytes"); continue
        want = gzip.decompress(f.read_bytes()).decode()
        if html == want:
            print(f"PASS {name}" + (f"  (river menu present: {len(menus)})" if menus else ""))
        else:
            bad += 1
            d = list(difflib.unified_diff(want.splitlines(), html.splitlines(), "golden", "now", n=1, lineterm=""))
            print(f"FAIL {name}: {len(d)} diff lines"); print("\n".join(d[:40])[:4000])
    srv.shutdown()
    if not record: print("ALL PASS" if not bad else f"{bad} FAILED"); sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
