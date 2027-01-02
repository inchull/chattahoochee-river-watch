"""Parser tests for the TVA and Duke scrapers and the shared schedule writer, against saved real payloads.
    /usr/bin/python3 -I tests/test_scrapers.py"""
import sys, json, pathlib, datetime, unittest
from zoneinfo import ZoneInfo
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import scrape_tva as tva, scrape_duke as duke, scrape_schedule as usace
from lib import schedule as S
FX = ROOT / "tests" / "fixtures"
ET = ZoneInfo("America/New_York")
row = lambda day, t, g="1": {"Day": day, "Time": t, "Generators": g}

class TVA(unittest.TestCase):
    def blocks(self, *rows): return tva.parse_releases(list(rows), ET)
    def test_fixture_south_holston(self):
        b = tva.parse_releases(json.loads((FX / "tva/generation-releases_SHDT1.json").read_text()), ET)
        self.assertTrue(b); self.assertTrue(all(x["end"] > x["start"] for x in b))
        for a, c in zip(b, b[1:]): self.assertEqual(a["end"], c["start"])   # contiguous coverage
    def test_noon_and_est(self):
        b = self.blocks(row("12/03/2026", "Noon - 5 PM EST"))[0]
        self.assertEqual((b["start"], b["end"]), ("2026-12-03T17:00Z", "2026-12-03T22:00Z"))
    def test_to_midnight(self):
        b = self.blocks(row("12/03/2026", "9 PM - Midnight EST", "0"))[0]
        self.assertEqual((b["start"], b["end"], b["value"]), ("2026-12-04T02:00Z", "2026-12-04T05:00Z", 0))
    def test_from_midnight(self):
        b = self.blocks(row("12/04/2026", "Midnight - 8 AM EST", "0"))[0]
        self.assertEqual((b["start"], b["end"]), ("2026-12-04T05:00Z", "2026-12-04T13:00Z"))
    def test_midnight_to_midnight_is_whole_day(self):
        b = self.blocks(row("12/04/2026", "Midnight - Midnight EST", "0"))[0]
        self.assertEqual((b["start"], b["end"]), ("2026-12-04T05:00Z", "2026-12-05T05:00Z"))
    def test_two_or_more(self):
        self.assertEqual(self.blocks(row("12/03/2026", "7 AM - 8 AM EST", "2 or more"))[0]["value"], 2)
    def test_edt_cst_cdt(self):
        self.assertEqual(self.blocks(row("07/01/2026", "6 AM - 7 AM EDT"))[0]["start"], "2026-07-01T10:00Z")
        self.assertEqual(self.blocks(row("12/03/2026", "5 AM - 8 AM CST"))[0]["start"], "2026-12-03T11:00Z")
        self.assertEqual(self.blocks(row("07/01/2026", "5 AM - 8 AM CDT"))[0]["start"], "2026-07-01T10:00Z")
    def test_central_fixture(self):
        b = tva.parse_releases(json.loads((FX / "tva/generation-releases_CEHT1.json").read_text()), ZoneInfo("America/Chicago"))
        self.assertEqual(b[0]["start"], "2026-12-03T06:00Z")   # Midnight CST
    def test_range_crossing_midnight(self):
        b = self.blocks(row("12/03/2026", "10 PM - 2 AM EST"))[0]
        self.assertEqual((b["start"], b["end"]), ("2026-12-04T03:00Z", "2026-12-04T07:00Z"))
    def test_dst_change_days(self):
        # Spring forward 2026-03-08: TVA labels each block with the zone in force
        b = self.blocks(row("03/08/2026", "Midnight - 1 AM EST", "0"), row("03/08/2026", "6 AM - 8 AM EDT"))
        self.assertEqual(b[0]["start"], "2026-03-08T05:00Z"); self.assertEqual(b[1]["start"], "2026-03-08T10:00Z")
        # Fall back 2026-11-01
        b = self.blocks(row("11/01/2026", "6 AM - 8 AM EST"))
        self.assertEqual(b[0]["start"], "2026-11-01T11:00Z")
        # No zone suffix: the dam's own zone, with DST applied
        self.assertEqual(self.blocks(row("07/01/2026", "6 AM - 7 AM"))[0]["start"], "2026-07-01T10:00Z")
    def test_minutes(self):
        self.assertEqual(self.blocks(row("12/03/2026", "6:30 AM - 7 AM EST"))[0]["start"], "2026-12-03T11:30Z")
    def test_empty_array_is_failure(self):
        with self.assertRaises(ValueError): tva.parse_releases(json.loads((FX / "tva/generation-releases_BRDT1-empty.json").read_text()), ET)
    def test_html_instead_of_json(self):
        body = (FX / "tva/generation-releases_SHDT1-noaccept.html").read_text()
        with self.assertRaises(Exception): tva.parse_releases(json.loads(body), ET)
    def test_observed_commas_and_hour_end(self):
        o = tva.parse_observed(json.loads((FX / "tva/observed-data-48-hours_WL.json").read_text()), ET)
        self.assertEqual(len(o), 48); self.assertTrue(any(x["cfs"] > 1000 for x in o))
        self.assertIsInstance(o[0]["tailwaterFt"], float); self.assertGreater(o[0]["tailwaterFt"], 1000)
    def test_lake_message(self):
        self.assertIn("spilling 240 cfs", tva.parse_message(json.loads((FX / "tva/lake-messages_WL.json").read_text())))
        self.assertEqual(tva.parse_message(json.loads((FX / "tva/lake-messages_SHDT1.json").read_text())), "")

class Duke(unittest.TestCase):
    def runs(self): return {r["riverName"]: r["Releases"] for r in json.loads((FX / "duke/duke-active-run.json").read_text())}
    def test_fixture_west_fork(self):
        b = duke.parse_river(self.runs()["West Fork"], ET)
        rel = [x for x in b if x["value"] == 1]
        self.assertTrue(rel); self.assertEqual(rel[0]["start"], "2026-12-03T10:00Z")
        for a, c in zip(b, b[1:]): self.assertEqual(a["end"], c["start"])
    def test_no_flow_day_is_published_zero(self):
        b = duke.parse_river([{"StartDateTime": "12/05/26 No Flow Release", "EndDateTime": "12/05/26 No Flow Release", "Units": "N/A"}], ET)
        self.assertEqual(b, [{"start": "2026-12-05T05:00Z", "end": "2026-12-06T05:00Z", "value": 0, "raw": "no release"}])
    def test_1159_is_midnight(self):
        b = duke.parse_river([{"StartDateTime": "12/03/2026 05:00:00 PM", "EndDateTime": "12/03/2026 11:59:00 PM", "Units": ""}], ET)
        self.assertEqual([x for x in b if x["value"]][0]["end"], "2026-12-04T05:00Z")
    def test_nothing_listed_is_failure(self):
        with self.assertRaises(ValueError): duke.parse_river([], ET)
    def test_config_offsets_match_duke_arrivals(self):
        """Duke's own arrival page vs rivers/tuckasegee.json, at the access points Duke names (within 5 min)."""
        arr = [a for a in duke.parse_arrivals(json.loads((FX / "duke/duke-flow-arrivals.json").read_text()), ET) if a["basin"] == "Nantahala"]
        runs = self.runs(); cfg = json.loads((ROOT / "rivers/tuckasegee.json").read_text())
        starts = {}
        for fork, name in (("west", "West Fork"), ("east", "East Fork")):
            for x in duke.parse_river(runs[name], ET):
                if x["value"]: starts.setdefault(fork, []).append(S.parse_utc(x["start"]))
        both = sorted(set(starts["west"]) & set(starts["east"]))
        group = {"West Fork": "west", "East Fork": "east", "Combined": "both"}
        acc = {"Cullowhee": "lena-davis-river-access", "Webster": "webster-sr-116-bridge"}
        checked = 0
        for a in arr:
            k = group.get(a["group"]); aid = acc.get(a["location"])
            if not k or not aid: continue
            t = S.parse_utc(a["arrive"])
            cand = both if k == "both" else [s for s in starts[k] if s not in both]
            st = max(s for s in cand if s <= t)
            off = (t - st).total_seconds() / 3600
            want = next(x for x in cfg["access"] if x["id"] == aid)["arrive"][k]
            self.assertLess(abs(off - want) * 60, 5, (a, off, want)); checked += 1
        self.assertGreaterEqual(checked, 4)

class Buford(unittest.TestCase):
    """The Corps' new JSON feed (saved 2027-01-01) and the merge with the old page."""
    body = (FX / "usace/sepa-schedule.json").read_text()
    now = datetime.datetime(2027, 1, 1, 16, 0, tzinfo=datetime.timezone.utc)
    def test_fixture_days_and_hours(self):
        days, revs = usace.parse_feed(self.body)
        self.assertEqual(revs, {"2026-12-29": 1, "2026-12-30": 2, "2026-12-31": 1})
        self.assertEqual(sorted(days["2026-12-30"]), list(range(24)))
        # Key "0700" is the hour starting 07:00 Eastern: the dam gauge rose at 07:15 on each of these days
        self.assertEqual({h: mw for h, mw in days["2026-12-30"].items() if mw > 20}, {7: 86.0})
        self.assertEqual({h: mw for h, mw in days["2026-12-31"].items() if mw > 20}, {7: 88.0})
    def test_2400_is_midnight_next_day(self):
        days, _ = usace.parse_feed(self.body)
        self.assertEqual(sorted(days["2026-12-29"]), list(range(1, 24)))   # first day: no "2400" from the day before
        self.assertEqual(list(days["2027-01-01"]), [0])
    def doc(self, hours, project="BUFORD"):
        return json.dumps({"schedules": [{"date": "2027-01-05", "revision": 1, "projects": {project: {"SCH": hours}}}]})
    def test_rejects_text_value(self):
        h = {f"{i:02d}00": 6 for i in range(1, 25)}; h["0700"] = "<img src=x onerror=alert(1)>"
        with self.assertRaises(ValueError): usace.parse_feed(self.doc(h))
    def test_rejects_short_day_missing_dam_and_empty(self):
        with self.assertRaises(ValueError): usace.parse_feed(self.doc({f"{i:02d}00": 6 for i in range(1, 10)}))
        with self.assertRaises(KeyError): usace.parse_feed(self.doc({f"{i:02d}00": 6 for i in range(1, 25)}, "CARTERS"))
        with self.assertRaises(ValueError): usace.parse_feed(json.dumps({"schedules": []}))
    def test_page_wins_and_differences_are_logged(self):
        feed, revs = usace.parse_feed(self.body)
        page = {"2026-12-30": {**{h: 6.0 for h in range(24)}, 6: 86.0}}       # page says 06:00, feed says 07:00
        out = usace.combine({"days": {}}, page, feed, revs, self.now)
        day = {h["hour"]: h["mw"] for h in out["days"]["2026-12-30"]}
        self.assertEqual((day[6], day[7]), (86.0, 6.0))
        self.assertEqual([(d["hour"], d["page"], d["feed"]) for d in out["compare"]["differ"]], [(6, 86.0, 6.0), (7, 6.0, 86.0)])
        self.assertIn("2026-12-31", out["days"])                               # days only the feed has are kept
        again = usace.combine(out, page, feed, revs, self.now)
        self.assertEqual(len(again["compare"]["differ"]), 2)                   # the same difference is logged once
    def test_feed_alone_keeps_stored_days(self):
        feed, revs = usace.parse_feed(self.body)
        store = {"days": {"2026-12-20": [{"hour": 7, "mw": 50.0}]}, "updated": "x"}
        out = usace.combine(store, None, feed, revs, self.now)
        self.assertEqual(out["days"]["2026-12-20"], [{"hour": 7, "mw": 50.0}])
        self.assertEqual(out["source"], usace.FEED); self.assertEqual(out["revisions"]["2026-12-30"], 2)
    def test_midnight_spill_is_not_a_posted_day(self):
        feed, revs = usace.parse_feed(self.body)
        out = usace.combine({"days": {}}, None, feed, revs, self.now)
        self.assertIn("2026-12-31", out["days"]); self.assertNotIn("2027-01-01", out["days"])
        out = usace.combine(out, {"2027-01-01": {h: 6.0 for h in range(1, 24)}}, feed, revs, self.now)
        self.assertEqual([h["hour"] for h in out["days"]["2027-01-01"]], list(range(24)))   # midnight comes back with the day
    def test_page_alone_and_pruning(self):
        store = {"days": {"2026-10-01": [{"hour": 7, "mw": 50.0}]}}
        out = usace.combine(store, {"2027-01-01": {h: 6.0 for h in range(1, 24)}}, None, None, self.now)
        self.assertEqual(list(out["days"]), ["2027-01-01"]); self.assertEqual(out["source"], usace.PAGE)

class Writer(unittest.TestCase):
    def test_refuses_empty(self):
        with self.assertRaises(ValueError): S.merge({"blocks": [{"start": "2026-12-01T00:00Z", "end": "2026-12-01T01:00Z", "value": 1}]}, {"blocks": []})
    def test_merge_replaces_covered_span_keeps_rest(self):
        now = S.now_utc(); f = lambda h: S.utc(now + datetime.timedelta(hours=h))
        old = {"blocks": [{"start": f(-30), "end": f(-24), "value": 1}, {"start": f(-2), "end": f(5), "value": 1}], "observed": [{"t": f(-1), "cfs": 9}]}
        new = {"blocks": [{"start": f(0), "end": f(10), "value": 0}], "observed": [{"t": f(0), "cfs": 10}]}
        m = S.merge(old, new)
        self.assertEqual([b["value"] for b in m["blocks"]], [1, 0])   # the overlapping old block is replaced
        self.assertEqual(len(m["observed"]), 2); self.assertEqual(m["horizon"], f(10))
    def test_prunes_old(self):
        now = S.now_utc(); f = lambda h: S.utc(now + datetime.timedelta(hours=h))
        m = S.merge({"blocks": [{"start": f(-24*60), "end": f(-24*59), "value": 1}]}, {"blocks": [{"start": f(0), "end": f(1), "value": 1}]})
        self.assertEqual(len(m["blocks"]), 1)

if __name__ == "__main__":
    unittest.main(verbosity=1)
