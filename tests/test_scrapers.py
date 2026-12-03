"""Parser tests for the TVA scraper and the shared schedule writer, against saved real payloads.
    /usr/bin/python3 -I tests/test_scrapers.py"""
import sys, json, pathlib, datetime, unittest
from zoneinfo import ZoneInfo
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import scrape_tva as tva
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
