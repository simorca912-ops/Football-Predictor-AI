#!/usr/bin/env python3
import gzip, json, os, tempfile, unittest
from importlib.machinery import SourceFileLoader
M = SourceFileLoader("calibration_shrinkage", ".github/scripts/evaluate-market-bin-calibration-shrinkage.py").load_module()

class Tests(unittest.TestCase):
    def ledger(self, rows):
        f = tempfile.NamedTemporaryFile(delete=False, suffix=".gz"); f.close()
        with gzip.open(f.name, "wt", encoding="utf-8") as out:
            for row in rows: out.write(json.dumps(row)+"\n")
        self.addCleanup(lambda: os.path.exists(f.name) and os.unlink(f.name))
        return f.name

    def row(self, day, event, label, selected=0, market="A", bin_id=10, baseline=.5):
        return {"event_id":event,"kickoff_utc":day+"T12:00:00Z","competition":"x",
                "market_key":market,"reliability_bin":bin_id,"observed_label":label,
                "calibrated_probability":.8,"exact_side_prior_baseline":baseline,
                "selected":selected,"qualification_status":"qualified"}

    def test_same_utc_date_does_not_train_itself(self):
        rows=[self.row("2025-01-01","a",1),self.row("2025-01-01","b",1)]
        result=M.run_alpha(self.ledger(rows), alpha=25, min_prior=1, p_min=0, lower_min=0, edge_min=0)
        self.assertEqual(result["shrunk_candidate_selected"],0)

    def test_shrinkage_moves_toward_competition_prior(self):
        rows=[self.row("2025-01-01","a",1,baseline=.1),self.row("2025-01-02","b",1,baseline=.1)]
        path=self.ledger(rows)
        result=M.run_alpha(path, alpha=1, min_prior=1, p_min=0, lower_min=0, edge_min=0)
        # The second-day forecast sees one prior success and shrinks toward 0.5.
        # It is selected with one candidate and its probability is not 1.0.
        self.assertEqual(result["shrunk_candidate_selected"],1)
        self.assertLess(result["shrunk_candidate"]["mean_probability_pct"],100)

    def test_market_bin_state_is_separate(self):
        rows=[self.row("2025-01-01","a",1,market="A",bin_id=10),
              self.row("2025-01-02","b",1,market="A",bin_id=11)]
        result=M.run_alpha(self.ledger(rows), alpha=1, min_prior=1, p_min=0, lower_min=0, edge_min=0)
        self.assertEqual(result["shrunk_candidate_selected"],0)

    def test_selected_only_filter_does_not_add_market_switches(self):
        rows=[self.row("2025-01-01","a",1,selected=1,baseline=.1),
              self.row("2025-01-02","b",1,selected=0,baseline=.1)]
        result=M.run_alpha(self.ledger(rows), alpha=1, min_prior=1, p_min=0, lower_min=0, edge_min=0)
        self.assertEqual(result["selected_only_filter"]["n"],1)
        self.assertEqual(result["market_switches_vs_baseline"],0)

    def test_threshold_sweep_retention_is_monotone(self):
        rows=[self.row("2025-01-01","a",1,selected=1,baseline=.8)]
        result=M.run_alpha(self.ledger(rows), alpha=1, min_prior=1, p_min=0, lower_min=0, edge_min=0)
        counts=[x["metrics"]["n"] for x in result["selected_only_threshold_sweep"]]
        self.assertEqual(counts, sorted(counts, reverse=True))

    def test_nonqualified_candidates_never_enter_shrinkage(self):
        row=self.row("2025-01-01","a",1)
        row["qualification_status"]="insufficient_prior_calibration_bin"
        result=M.run_alpha(self.ledger([row]), alpha=1, min_prior=1, p_min=0, lower_min=0, edge_min=0)
        self.assertEqual(result["shrunk_candidate_selected"],0)

    def test_timezone_is_required(self):
        row=self.row("2025-01-01","a",1); row["kickoff_utc"]="2025-01-01T12:00:00"
        with self.assertRaises(ValueError):
            M.run_alpha(self.ledger([row]), alpha=25)

    def test_utc_date_is_normalized_before_batching(self):
        # These timestamps fall on different UTC dates despite sharing local date.
        rows=[self.row("2025-01-01","a",1,baseline=.1), self.row("2025-01-01","b",1,baseline=.1)]
        rows[0]["kickoff_utc"]="2025-01-01T22:00:00Z"
        rows[1]["kickoff_utc"]="2025-01-01T23:30:00-02:00" # 2025-01-02 UTC
        result=M.run_alpha(self.ledger(rows), alpha=1, min_prior=1, p_min=0, lower_min=0, edge_min=0)
        self.assertEqual(result["shrunk_candidate_selected"],1)

if __name__ == "__main__":
    unittest.main()
