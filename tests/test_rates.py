"""Tests du relevé des contrats de taux (scripts/update-rates.py). Lancer : python3 -m unittest tests.test_rates"""
import importlib.util
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("update_rates", ROOT / "scripts/update-rates.py")
rates = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rates)


class Rates(unittest.TestCase):
    def test_symbols(self):
        symbols = rates.symbols_for(date(2026, 12, 5))
        self.assertEqual(symbols[0], "CBOT:ZQZ2026")
        self.assertEqual(symbols[14], "CBOT:ZQG2028")
        self.assertEqual([s for s in symbols if "FST3" in s][:2], ["EUREX:FST3U2026", "EUREX:FST3Z2026"])
        self.assertEqual(len(symbols), 25)
        self.assertEqual(rates.third_wednesday(2027, 3), date(2027, 3, 17))

    def test_checks(self):
        ok = {"close": 95.93, "description": "30 Day Federal Funds Futures (Dec 2026)"}
        self.assertIsNone(rates.check_quote("CBOT:ZQZ2026", ok, 95.9))
        self.assertIn("différente", rates.check_quote("CBOT:ZQF2027", ok, None))
        self.assertIn("écart", rates.check_quote("CBOT:ZQZ2026", ok, 94.9))
        self.assertIn("hors bornes", rates.check_quote("FX_IDC:USDMAD", {"close": 1.01}, None))
        self.assertIsNone(rates.check_quote("FX_IDC:EURMAD", {"close": 11.01}, 10.98))

    def test_input_is_merged_into_history(self):
        today = date(2026, 12, 8)
        quotes = {s: {"close": 95.9 if ":ZQ" in s else 97.2 if "FST3" in s else 1.08 if "EURUSD" in s else 11.0 if "EURMAD" in s else 10.2,
                      "description": ""} for s in rates.symbols_for(today)}
        quotes["CBOT:ZQF2027"]["close"] = 92.0  # saut de 380 pb : écarté
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "releve.json"
            source.write_text(json.dumps({"data": quotes}))
            sys.argv = ["update-rates.py", folder, "--input", str(source), "--today", today.isoformat()]
            code = rates.main()
            feed = json.loads((Path(folder) / "rates-futures.json").read_text())
        self.assertEqual(code, 0)
        self.assertEqual(feed["asOf"], "2026-12-08")
        self.assertEqual(feed["series"]["CBOT:ZQZ2026"][-1], ["2026-12-08", 95.9])
        self.assertIn("CBOT:ZQF2027", feed["status"]["rejected"])
        self.assertEqual(feed["series"]["CBOT:ZQF2027"][-1][0], "2026-12-04")  # historique intégré conservé
        self.assertGreater(len(feed["series"]["FX_IDC:EURMAD"]), 250)


if __name__ == "__main__":
    unittest.main()
