"""Buford Dam hourly generation schedule (USACE Mobile District) into data/schedule.json (rolling 45 days).

Two sources, read on every run:
  page: https://spatialdata.usace.army.mil/hydropower/ - the old web page. The Corps retires it after 31 Jan 2027.
  feed: the JSON file behind its replacement, https://water.usace.army.mil/office/sam/generation.
While both answer, the page's hours win and every hour where the two disagree is logged in the file
("compare"), so a difference in hours or time zone shows up while there is still something to compare against.
When the page is gone the feed carries on alone. A source that fails leaves the stored data as it is; the run
fails only when both do. Last success and last error per source go to data/status.json.

Feed hours. Each day has keys "0100".."2400". Checked against the dam gauge (USGS 02334430) and the old page
for 29-31 Dec 2026: key "0700" is generation from 07:00 to 08:00 Eastern. That is the hour ENDING 07:00 in
Central time, the Mobile District's own zone. So key HH00 is stored as the hour starting HH:00 Eastern, and
"2400" is 00:00 the next day. Eastern and Central change clocks together, so this holds all year.
"""
import json, re, sys, html, urllib.request, urllib.parse, http.cookiejar, datetime, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from lib import schedule as S
PAGE = "https://spatialdata.usace.army.mil/hydropower/"
FEED = "https://cwms-data.usace.army.mil/cwms-data/clobs/SEPA_SCHEDULE.JSON?office=SAM"
PLANT = "2"        # BUFORD DAM/LAKE SIDNEY LANIER on the old page
PROJECT = "BUFORD"  # the same dam in the feed
OUT = S.ROOT / "data" / "schedule.json"
KEEP_DIFFS = 60

# ---- old page: {day: {hour: mw}} ----
def page_hours(page):
    rows = re.findall(r'(\d{1,2}:\d\d [ap]m) - \d{1,2}:\d\d [ap]m\s*</td>\s*<td[^>]*>\s*([\d.]+)', page)
    return {datetime.datetime.strptime(t, "%I:%M %p").hour: float(mw) for t, mw in rows}

def fetch_page():
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    opener.addheaders = [("User-Agent", S.UA)]
    hidden = lambda p: {m.group(1): html.unescape(m.group(2)) for m in re.finditer(r'<input[^>]+name="(__[A-Z]+)"[^>]*value="([^"]*)"', p)}
    post = lambda p, fields: opener.open(PAGE, urllib.parse.urlencode({**hidden(p), **fields}).encode(), timeout=40).read().decode("utf-8", "ignore")
    page = opener.open(PAGE, timeout=40).read().decode("utf-8", "ignore")
    page = post(page, {"__EVENTTARGET": "Plant_Selector", "Plant_Selector": PLANT})
    days = {}
    for d in re.findall(r'<option[^>]*value="(\d{1,2}/\d{1,2}/\d{4})"', page):
        hrs = page_hours(post(page, {"__EVENTTARGET": "Date_Selector", "Plant_Selector": PLANT, "Date_Selector": d}))
        if len(hrs) >= 20: days[datetime.datetime.strptime(d, "%m/%d/%Y").date().isoformat()] = hrs
    if not days: raise ValueError("no schedule days on the page")
    return days

# ---- new feed: ({day: {hour: mw}}, {day: revision}) ----
def parse_feed(body):
    """body: the JSON text the Corps serves. Its "value" field is itself JSON text holding the schedules."""
    outer = json.loads(body)
    doc = json.loads(outer["value"]) if isinstance(outer.get("value"), str) else outer
    days, revs = {}, {}
    for sch in doc["schedules"]:
        day = datetime.date.fromisoformat(sch["date"])
        hours = sch["projects"][PROJECT]["SCH"]
        got = 0
        for key, mw in hours.items():
            if not re.fullmatch(r"\d{4}", key): continue          # "TOTAL"
            if isinstance(mw, bool) or not isinstance(mw, (int, float)): raise ValueError(f"{sch['date']} {key}: not a number: {mw!r}")
            h, mins = int(key[:2]), int(key[2:])
            if mins or not 1 <= h <= 24: raise ValueError(f"{sch['date']}: unexpected hour key {key!r}")
            d = day + datetime.timedelta(days=h // 24)            # "2400" is 00:00 the next day
            days.setdefault(d.isoformat(), {})[h % 24] = float(mw); got += 1
        if got < 20: raise ValueError(f"{sch['date']}: only {got} hours for {PROJECT}")
        rev = sch.get("revision")
        revs[day.isoformat()] = rev if isinstance(rev, int) and not isinstance(rev, bool) else None
    if not days: raise ValueError("no schedule days in the feed")
    return days, revs

def fetch_feed():
    req = urllib.request.Request(FEED, headers={"User-Agent": S.UA, "Accept": "application/json;version=2"})
    return parse_feed(urllib.request.urlopen(req, timeout=40).read().decode("utf-8"))

# ---- merge ----
def combine(store, page, feed, revs, now):
    """Stored days, then the feed, then the page on top. Returns the new store (days as sorted hour lists)."""
    days = {d: {int(h["hour"]): float(h["mw"]) for h in hrs} for d, hrs in store.get("days", {}).items()}
    for d, hrs in (feed or {}).items(): days.setdefault(d, {}).update(hrs)
    for d, hrs in (page or {}).items(): days[d] = {**days.get(d, {}), **hrs}
    stamp = now.isoformat(timespec="minutes")
    cmp_ = dict(store.get("compare") or {}); cmp_.setdefault("hoursChecked", 0); diffs = list(cmp_.get("differ", []))
    if page and feed:
        seen = {(x["day"], x["hour"], x["page"], x["feed"]) for x in diffs}
        for d in sorted(set(page) & set(feed)):
            # Hour 0 is left out: the feed files midnight under the next day, the page under the same day
            for h in sorted(set(page[d]) & set(feed[d]) - {0}):
                cmp_["hoursChecked"] += 1
                if page[d][h] != feed[d][h] and (d, h, page[d][h], feed[d][h]) not in seen:
                    diffs.append({"day": d, "hour": h, "page": page[d][h], "feed": feed[d][h], "seen": stamp})
        cmp_["lastCompared"] = stamp
    cmp_["differ"] = diffs[-KEEP_DIFFS:]
    cut = (now.date() - datetime.timedelta(days=S.KEEP_DAYS)).isoformat()
    out = dict(store)
    # The feed's last day spills its "2400" hour into the next day. A day holding only that is not posted yet, and the
    # page reads any stored day as a full schedule ("no release"), so it is left out until the rest arrives.
    out["days"] = {d: [{"hour": h, "mw": hrs[h]} for h in sorted(hrs)] for d, hrs in sorted(days.items())
                   if d >= cut and set(hrs) != {0}}
    out["updated"] = stamp
    out["source"] = PAGE if page else FEED
    out["compare"] = cmp_
    if revs: out["revisions"] = {d: r for d, r in sorted({**store.get("revisions", {}), **revs}.items()) if d >= cut}
    return out

def main():
    got = {}
    for name, fn in (("page", fetch_page), ("feed", fetch_feed)):
        try:
            try: got[name] = fn()
            except OSError: got[name] = fn()      # one retry: both hosts drop the odd connection
            days = got[name][0] if name == "feed" else got[name]
            S.record_status(f"usace-buford-{name}", True, counts={"days": len(days)})
        except Exception as e:
            print(f"{name} failed: {e}", file=sys.stderr)
            S.record_status(f"usace-buford-{name}", False, e)
    if not got: raise SystemExit("Buford: neither the old page nor the new feed answered; stored schedule left as it is")
    feed, revs = got.get("feed", (None, None))
    store = json.loads(OUT.read_text()) if OUT.exists() else {"days": {}}
    out = combine(store, got.get("page"), feed, revs, S.now_utc())
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print("page days:", sorted(got.get("page") or {}), "| feed days:", sorted(feed or {}), "| stored:", list(out["days"])[-7:],
          "| hours compared so far:", out["compare"]["hoursChecked"], "differing:", len(out["compare"]["differ"]))

if __name__ == "__main__":
    main()
