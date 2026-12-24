#!/usr/bin/env python3
import json, os, tempfile, unittest
from importlib.machinery import SourceFileLoader
M = SourceFileLoader("prospective_forecaster", ".github/scripts/forecast-one-fixture-prospective.py").load_module()

class ProspectiveForecastTests(unittest.TestCase):
    def fixture(self):
        return {"eventId":"future-1","date":"2026-01-10T18:00:00Z","league":"eng.1",
                "homeTeamId":"H","awayTeamId":"A"}
    def scores(self):
        rows=[]
        for i in range(1,31):
            day=f"2025-12-{i:02d}T12:00:00Z"
            rows.append({"eventId":f"e{i}","date":day,"league":"eng.1",
                         "homeTeamId":"H" if i%2 else "x","awayTeamId":"A" if i%2 else "y",
                         "homeFT":2,"awayFT":0})
        return rows
    def test_forecast_returns_auditable_abstention_without_calibration(self):
        r=M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T10:00:00Z")
        self.assertEqual(r["status"],"abstain")
        self.assertEqual(r["candidate_count"],34)
        self.assertFalse(r["odds_used"])
    def test_frozen_selector_can_select_with_strictly_prior_market_bin_evidence(self):
        base=M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T10:00:00Z")
        probs=M.market_probabilities(base["lambda_home"],base["lambda_away"])
        history=[]
        for key,p in probs.items():
            for i in range(300):
                history.append({"kickoff_utc":f"2025-12-{(i%20)+1:02d}T12:00:00Z",
                                "competition":"other","market_key":key,
                                "raw_poisson_probability":p,"observed_label":1,"qualification_status":"qualified"})
            for i in range(100):
                history.append({"kickoff_utc":f"2025-12-{(i%20)+1:02d}T13:00:00Z",
                                "competition":"eng.1","market_key":key,
                                "raw_poisson_probability":p,"observed_label":1 if i < 50 else 0,"qualification_status":"qualified"})
        result=M.forecast_one(self.fixture(),self.scores(),history,"2026-01-10T10:00:00Z")
        self.assertEqual(result["status"],"selected")
        self.assertIn(result["selected_market"],probs)
        self.assertGreaterEqual(result["selected_probability"],.70)
        self.assertGreaterEqual(result["selected_wilson_lower95"],.65)
        self.assertEqual(result["arm_a"]["selected_market"],result["selected_market"])
        self.assertEqual(result["arm_b"]["status"],"selected")
        self.assertEqual(result["arm_b"]["selected_market"],result["arm_a"]["selected_market"])
        self.assertGreaterEqual(result["arm_b"]["selected_probability"],.80)
        self.assertFalse(result["arm_b_market_switching"])

    def test_arm_b_abstains_below_threshold_without_switching(self):
        base=M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T10:00:00Z")
        probs=M.market_probabilities(base["lambda_home"],base["lambda_away"])
        history=[]
        for key,p in probs.items():
            for i in range(300):
                history.append({"kickoff_utc":f"2025-12-{(i%20)+1:02d}T12:00:00Z",
                                "competition":"other","market_key":key,
                                "raw_poisson_probability":p,"observed_label":1,"qualification_status":"qualified"})
            for i in range(100):
                history.append({"kickoff_utc":f"2025-12-{(i%20)+1:02d}T13:00:00Z",
                                "competition":"eng.1","market_key":key,
                                "raw_poisson_probability":p,"observed_label":0,"qualification_status":"qualified"})
        result=M.forecast_one(self.fixture(),self.scores(),history,"2026-01-10T10:00:00Z")
        self.assertEqual(result["arm_a"]["status"],"selected")
        self.assertEqual(result["arm_b"]["status"],"abstain")
        self.assertIsNone(result["arm_b"]["selected_market"])
        self.assertEqual(result["arm_b"]["candidate_market_before_filter"],result["arm_a"]["selected_market"])

    def test_arm_b_uses_only_frozen_qualified_prior_rows(self):
        base=M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T10:00:00Z")
        probs=M.market_probabilities(base["lambda_home"],base["lambda_away"])
        history=[]
        for key,p in probs.items():
            for i in range(300):
                history.append({"kickoff_utc":f"2025-12-{(i%20)+1:02d}T12:00:00Z",
                                "competition":"other","market_key":key,
                                "raw_poisson_probability":p,"observed_label":1,
                                "qualification_status":"failed_frozen_selector_gates"})
            for i in range(100):
                history.append({"kickoff_utc":f"2025-12-{(i%20)+1:02d}T13:00:00Z",
                                "competition":"eng.1","market_key":key,
                                "raw_poisson_probability":p,"observed_label":1 if i < 50 else 0,
                                "qualification_status":"qualified"})
        result=M.forecast_one(self.fixture(),self.scores(),history,"2026-01-10T10:00:00Z")
        self.assertEqual(result["arm_a"]["status"],"selected")
        self.assertEqual(result["arm_b"]["status"],"abstain")
        self.assertEqual(result["arm_b"]["selected_bin_prior_n"],100)
        self.assertAlmostEqual(result["arm_b"]["candidate_shrunk_probability"],.5)

    def test_six_hour_barrier_is_enforced(self):
        with self.assertRaises(ValueError):
            M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T12:01:00Z")
    def test_exactly_six_hours_before_kickoff_is_accepted(self):
        r=M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T12:00:00Z")
        self.assertEqual(r["status"],"abstain")
        self.assertEqual(r["reason"],"no_candidate_passed_frozen_selector_gates")
        self.assertTrue(M.validate_forecast_record(r))

    def test_same_utc_date_score_history_is_excluded(self):
        scores=self.scores()+[{"eventId":"same-day","date":"2026-01-10T08:00:00Z","league":"eng.1",
                              "homeTeamId":"H","awayTeamId":"A","homeFT":9,"awayFT":0}]
        r=M.forecast_one(self.fixture(),scores,[],"2026-01-10T10:00:00Z")
        self.assertEqual(r["status"],"abstain")
        self.assertAlmostEqual(r["lambda_home"], M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T10:00:00Z")["lambda_home"])
    def test_same_utc_date_calibration_is_excluded(self):
        row={"kickoff_utc":"2026-01-10T08:00:00Z","competition":"eng.1","market_key":"TOTAL_O0.5",
             "raw_poisson_probability":.9,"observed_label":1}
        r=M.forecast_one(self.fixture(),self.scores(),[row]*200,"2026-01-10T10:00:00Z")
        self.assertEqual(r["eligible_candidate_count"],0)
    def test_timezone_required_for_history(self):
        with self.assertRaises(ValueError):
            M.forecast_one(self.fixture(),[{"date":"2025-12-01T12:00:00","league":"eng.1"}],[],"2026-01-10T10:00:00Z")
    def test_append_is_idempotency_guarded_and_append_only(self):
        r=M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T10:00:00Z")
        with tempfile.TemporaryDirectory() as d:
            path=os.path.join(d,"forecasts.jsonl")
            M.append_forecast_jsonl(path,r)
            before=open(path,encoding="utf-8").read()
            with self.assertRaises(ValueError): M.append_forecast_jsonl(path,r)
            self.assertEqual(open(path,encoding="utf-8").read(),before)
    def test_validator_rejects_odds_and_invalid_selection(self):
        r=M.forecast_one(self.fixture(),self.scores(),[],"2026-01-10T10:00:00Z")
        bad=dict(r);bad["odds_used"]=True
        with self.assertRaises(ValueError): M.validate_forecast_record(bad)
        bad=dict(r);bad["selected_market"]="TOTAL_O0.5"
        with self.assertRaises(ValueError): M.validate_forecast_record(bad)

if __name__ == "__main__": unittest.main()
