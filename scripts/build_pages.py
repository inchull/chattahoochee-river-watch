"""Generate the per-river pages (<slug>/index.html) from templates/river.html and rivers/index.json,
and refresh the small river menu (between <!-- river-menu --> markers) on every page, index.html included.
Run after adding or renaming a river:  python3 -I scripts/build_pages.py"""
import re, json, html, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
V = "20261221b"
rivers = json.loads((ROOT / "rivers/index.json").read_text())["rivers"]
MENU = re.compile(r"<!-- river-menu -->.*?<!-- /river-menu -->", re.S)

def menu(current, depth):
    up = "../" * depth
    links = []
    # The Chattahoochee page (site root) lists only the other rivers; river pages list all, current one marked
    for r in [x for x in rivers if depth or x["slug"] != current]:
        href = up + r["path"] if (up + r["path"]) else "./"
        cur = ' aria-current="page"' if r["slug"] == current else ""
        links.append(f'<a href="{href}"{cur}>{html.escape(r["name"])}</a>')
    return f'<!-- river-menu --><nav class="rivers" aria-label="Rivers">{"Rivers" if depth else "Other rivers"}: {" · ".join(links)}</nav><!-- /river-menu -->'

def put_menu(path, current, depth):
    s = path.read_text()
    if not MENU.search(s): raise SystemExit(f"{path}: no river-menu markers")
    path.write_text(MENU.sub(lambda m: menu(current, depth), s, count=1))

tpl = (ROOT / "templates/river.html").read_text()
for r in rivers:
    if r["tier"] != "lite": continue
    cfg = json.loads((ROOT / "rivers" / f"{r['slug']}.json").read_text())
    desc = f"When {cfg['name']} releases reach each access point: dam schedule, wading windows and gauges, {cfg['subtitle']}."
    page = (tpl.replace("{{SLUG}}", r["slug"]).replace("{{NAME}}", html.escape(cfg["name"])).replace("{{SHORT}}", html.escape(cfg["shortName"]))
               .replace("{{SUBTITLE}}", html.escape(cfg["subtitle"])).replace("{{DESC}}", html.escape(desc)).replace("{{V}}", V))
    out = ROOT / r["path"] / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(page)
    put_menu(out, r["slug"], 1)
    print("wrote", out.relative_to(ROOT))
put_menu(ROOT / "index.html", "chattahoochee", 0)
print("menu updated in index.html")
