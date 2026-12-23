import csv
import importlib.util
import os
import tempfile
import unittest

PATH = ".github/scripts/evaluate-best-market-error-intelligence.py"
SPEC = importlib.util.spec_from_file_location("error_intel", PATH)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ErrorIntelligenceTests(unittest.TestCase):
    def row(self, fixture="f1", market="u35", label=1, p=.9, baseline=.85):
        return {
            "fixture_id": fixture, "kickoff_utc": "2026-08-01T12:00:00Z",
            "competition": "ENG1", "market_key": market, "family": "goals",
            "side": "under", "probability": p, "baseline_hit": baseline,
            "label": label, "selected": True, "home_away_role": "home",
            "history_band": "10_plus", "data_coverage_band": "complete",
            "season": 2026, "probability_band": "0.90-1.00"
        }

    def test_reports_overconfidence_and_errors_without_changing_probabilities(self):
        rows = [self.row("f1", label=1), self.row("f2", label=0)]
        report = MODULE.build_report(rows)
        overall = report["overall_selected"]
        self.assertEqual(overall["n"], 2)
        self.assertEqual(overall["errors"], 1)
        self.assertAlmostEqual(overall["mean_predicted_probability"], .9)
        self.assertAlmostEqual(overall["calibration_gap_observed_minus_predicted"], -.4)
        self.assertEqual(rows[0]["probability"], .9)

    def test_small_slices_are_marked_not_promoted(self):
        report = MODULE.build_report([self.row()])
        self.assertEqual(report["overall_selected"]["status"], "small_sample")

    def test_unselected_candidates_are_not_counted_as_picks(self):
        row = self.row()
        row["selected"] = False
        report = MODULE.build_report([row])
        self.assertEqual(report["selected_rows"], 0)
        self.assertEqual(report["abstained_or_unselected_rows"], 1)

    def test_duplicate_fixture_market_side_rejected(self):
        content = [self.row(), self.row()]
        with tempfile.NamedTemporaryFile("w", newline="", delete=False, encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(content[0]))
            writer.writeheader()
            writer.writerows(content)
            path = handle.name
        try:
            with self.assertRaises(ValueError):
                MODULE.validate_rows(path)
        finally:
            os.unlink(path)

    def test_naive_kickoff_timestamp_rejected(self):
        row = self.row()
        row["kickoff_utc"] = "2026-08-01T12:00:00"
        with tempfile.NamedTemporaryFile("w", newline="", delete=False, encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(row))
            writer.writeheader()
            writer.writerow(row)
            path = handle.name
        try:
            with self.assertRaises(ValueError):
                MODULE.validate_rows(path)
        finally:
            os.unlink(path)


if __name__ == "__main__":
    unittest.main()
