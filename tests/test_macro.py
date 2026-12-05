"""Tests du collecteur macro (scripts/macro_lib.py, scripts/update-macro.py). Lancer : python3 -m unittest tests.test_macro"""
import importlib.util
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import macro_lib as lib  # noqa: E402

spec = importlib.util.spec_from_file_location("update_macro", ROOT / "scripts/update-macro.py")
update_macro = importlib.util.module_from_spec(spec)
spec.loader.exec_module(update_macro)
FIXTURES = ROOT / "tests/fixtures/macro"


class Parsers(unittest.TestCase):
    def test_fred_keeps_negative_values_and_skips_gaps(self):
        raw = "observation_date,T10Y3M\n2026-12-01,-0.12\n2026-12-02,.\n2026-12-03,0.05\n"
        self.assertEqual(lib.fred_rows(raw, date(2026, 1, 1), 2), [["2026-12-01", -0.12], ["2026-12-03", 0.05]])
        with self.assertRaises(lib.SourceError):
            lib.fred_rows("<html>", date(2026, 1, 1), 2)

    def test_ecb_periods(self):
        self.assertEqual(lib.ecb_period("2026-11"), "2026-11-01")
        self.assertEqual(lib.ecb_period("2026-Q3"), "2026-07-01")
        self.assertEqual(lib.ecb_period("2026-12-04"), "2026-12-04")
        raw = "KEY,FREQ,TIME_PERIOD,OBS_VALUE\nICP.M,M,2026-10,2.4\nICP.M,M,2026-11,2.6\nICP.M,M,2026-12,NaN\n"
        self.assertEqual(lib.ecb_rows(raw, date(2026, 1, 1), 1), [["2026-10-01", 2.4], ["2026-11-01", 2.6]])

    def test_bam_reference_rates(self):
        rows = lib.bam_rows((FIXTURES / "bam-cours.html").read_text())
        self.assertEqual(rows["EUR"], [["2026-12-03", 10.979], ["2026-12-04", 11.0046]])
        self.assertEqual(rows["USD"], [["2026-12-03", 10.147], ["2026-12-04", 10.18]])
        with self.assertRaises(lib.SourceError):
            lib.bam_rows("<html><body>Maintenance</body></html>")

    def test_steps_and_checks(self):
        rows = [["2026-09-14", 2.25], ["2026-09-15", 2.25], ["2026-09-16", 2.5], ["2026-09-17", 2.5], ["2026-12-04", 2.5]]
        self.assertEqual(lib.compress_steps(rows), [["2026-09-14", 2.25], ["2026-09-16", 2.5], ["2026-12-04", 2.5]])
        self.assertEqual(lib.check_rows("eaDfr", [["2026-01-01", 2.0], ["2026-01-02", 2.0]]), [])
        self.assertTrue(lib.check_rows("eaDfr", [["2026-01-02", 2.0], ["2026-01-01", 2.0]]))
        self.assertTrue(lib.check_rows("usUnrate", [["2026-01-01", 45]]))
        self.assertEqual(lib.merge_append([["2026-12-02", 1], ["2026-12-03", 2]], [["2026-12-03", 3], ["2026-12-04", 4]]),
                         [["2026-12-02", 1], ["2026-12-03", 3], ["2026-12-04", 4]])

    def test_every_series_is_well_formed(self):
        for key, item in lib.SERIES.items():
            self.assertIn(item["source"], {"fred", "ecb", "bam"}, key)
            self.assertIn(item["freq"], lib.STALE_DAYS, key)
            self.assertTrue(item["bounds"][0] < item["bounds"][1], key)
            if item["source"] == "ecb":
                self.assertTrue(all("/" in i for i in item["ids"]), key)
            self.assertTrue(lib.page_url(key).startswith("https://"), key)


class Update(unittest.TestCase):
    def test_failed_series_keep_previous_version_and_bam_accumulates(self):
        calls = []

        def fake_get(url, timeout=40):
            calls.append(url)
            if "bkam.ma" in url:
                return (FIXTURES / "bam-cours.html").read_text()
            if "id=EFFR" in url:
                return "observation_date,EFFR\n2026-12-03,3.88\n2026-12-04,3.88\n"
            raise lib.SourceError("hors ligne")

        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            (out / "macro-feed.json").write_text(json.dumps({"schema": 1, "series": {
                "madEur": {"rows": [["2026-12-02", 10.95]], "id": "EUR"},
                "us2y": {"rows": [["2026-12-02", 4.1]], "id": "DGS2"}}}))
            original = lib.get
            lib.get = fake_get
            sys.argv = ["update-macro.py", folder, "--today", "2026-12-05", "--only", "usEffr,madEur,madUsd,us2y"]
            try:
                code = update_macro.main()
            finally:
                lib.get = original
            feed = json.loads((out / "macro-feed.json").read_text())
            status = json.loads((out / "macro-status.json").read_text())
        self.assertEqual(code, 0)  # échec récent : pas encore d’alerte
        self.assertEqual(feed["series"]["usEffr"]["rows"][-1], ["2026-12-04", 3.88])
        self.assertEqual(feed["series"]["madEur"]["rows"], [["2026-12-02", 10.95], ["2026-12-03", 10.979], ["2026-12-04", 11.0046]])
        self.assertEqual(feed["series"]["us2y"]["rows"], [["2026-12-02", 4.1]])
        self.assertEqual(status["series"]["us2y"]["status"], "error")
        self.assertTrue(status["sources"]["fred"]["ok"])
        self.assertEqual(sum("bkam.ma" in c for c in calls), 1)  # une seule lecture pour EUR et USD


if __name__ == "__main__":
    unittest.main()
