import runpy
import unittest

MODULE = runpy.run_path(".github/scripts/evaluate-per-match-best-market-selector.py")
select = MODULE["select"]
metrics = MODULE["metrics"]

class SelectorTests(unittest.TestCase):
    def row(self, fixture, market, p, lower, baseline, label):
        return {"fixture_id": fixture, "market_key": market, "side": "yes",
                "probability": p, "lower95": lower, "baseline_hit": baseline,
                "label": label, "family": "goals", "competition": "test"}

    def test_selects_highest_reliable_lower_bound(self):
        rows = [self.row("m1", "goals_a", .82, .74, .68, 1),
                self.row("m1", "goals_b", .91, .70, .65, 1)]
        picks, total = select(rows)
        self.assertEqual(total, 1)
        self.assertEqual(picks[0]["market_key"], "goals_a")

    def test_abstains_when_no_candidate_clears_all_gates(self):
        rows = [self.row("m1", "goals_a", .69, .68, .60, 1),
                self.row("m2", "goals_b", .85, .64, .60, 1)]
        picks, total = select(rows)
        self.assertEqual(total, 2)
        self.assertEqual(picks, [])

    def test_baseline_hit_rate_is_expected_accuracy_not_half_threshold_classifier(self):
        rows = [{"probability": .8, "baseline_hit": .8, "label": 1},
                {"probability": .8, "baseline_hit": .2, "label": 1}]
        result = metrics(rows)
        self.assertEqual(result["selected_market_baseline_expected_accuracy"], .5)
        self.assertEqual(result["accuracy_lift_pp"], 50.0)

    def test_duplicate_fixture_market_side_is_rejected(self):
        rows = [self.row("m1", "same", .82, .74, .68, 1),
                self.row("m1", "same", .81, .73, .67, 1)]
        with self.assertRaises(ValueError):
            select(rows)

if __name__ == "__main__":
    unittest.main()
