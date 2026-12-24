#!/usr/bin/env python3
import json, os, tempfile, unittest
from importlib.machinery import SourceFileLoader
M=SourceFileLoader("append_settlements",".github/scripts/append-prospective-settlements.py").load_module()

def forecast():
    return {"event_id":"e1","kickoff_utc":"2026-12-23T12:00:00Z","forecasted_at_utc":"2026-12-23T05:00:00Z",
            "competition":"eng.1","home_team_id":"h","away_team_id":"a",
            "arm_a":{"status":"selected","selected_market":"1X2_HOME","selected_probability":.8},
            "arm_b":{"status":"abstain","selected_market":None}}

def settlement(arm="ARM_A",market="1X2_HOME",label=1):
    return {"schema_version":"prospective-settlement-v1","event_id":"e1","arm":arm,
            "kickoff_utc":"2026-12-23T12:00:00+00:00","forecasted_at_utc":"2026-12-23T05:00:00Z",
            "competition":"eng.1","home_team_id":"h","away_team_id":"a","market_key":market,
            "forecast_probability":.8 if market else None,"forecast_status":"selected" if market else "abstain",
            "observed_label":label,"home_ft":2,"away_ft":0,"result_source":"ESPN","result_archive_sha256":"abc","odds_used":False}

class ImmutableSettlementLedgerTests(unittest.TestCase):
    def test_append_and_skip_identical_settlement(self):
        with tempfile.TemporaryDirectory() as d:
            p=os.path.join(d,"settlements.jsonl")
            forecasts={"e1":forecast()}
            first=M.append_settlements(p,[settlement()],forecasts)
            second=M.append_settlements(p,[settlement()],forecasts)
            self.assertEqual(first["appended"],1)
            self.assertEqual(second["identical_duplicates_skipped"],1)
    def test_rejects_changed_existing_settlement(self):
        with tempfile.TemporaryDirectory() as d:
            p=os.path.join(d,"settlements.jsonl");f={"e1":forecast()}
            M.append_settlements(p,[settlement()],f)
            bad=settlement();bad["observed_label"]=0
            with self.assertRaises(ValueError):M.append_settlements(p,[bad],f)
    def test_refreshed_espn_archive_hash_is_idempotent(self):
        with tempfile.TemporaryDirectory() as d:
            p=os.path.join(d,"settlements.jsonl");f={"e1":forecast()}
            first=settlement()
            M.append_settlements(p,[first],f)
            refreshed=settlement();refreshed["result_archive_sha256"]="new-archive-hash"
            result=M.append_settlements(p,[refreshed],f)
            self.assertEqual(result["appended"],0)
            self.assertEqual(result["identical_duplicates_skipped"],1)
            saved=M.read_jsonl(p)
            self.assertEqual(saved[0]["result_archive_sha256"],"abc")
    def test_rejects_wrong_market_and_wrong_label(self):
        f={"e1":forecast()}
        bad=settlement(market="A_U3.5")
        with self.assertRaises(ValueError):M.validate_settlement(bad,f)
        bad=settlement(label=0)
        with self.assertRaises(ValueError):M.validate_settlement(bad,f)
    def test_abstention_has_no_market_label(self):
        f={"e1":forecast()}
        row=settlement(arm="ARM_B",market=None,label=None)
        row["forecast_status"]="abstain"
        self.assertTrue(M.validate_settlement(row,f))
        row["observed_label"]=0
        with self.assertRaises(ValueError):M.validate_settlement(row,f)
    def test_rejects_missing_forecast_or_odds(self):
        with self.assertRaises(ValueError):M.validate_settlement(settlement(),{})
        bad=settlement();bad["odds_used"]=True
        with self.assertRaises(ValueError):M.validate_settlement(bad,{"e1":forecast()})

    def test_schedule_revised_events_are_excluded_from_normal_settlement(self):
        rows=[forecast(),dict(forecast(),event_id="e2")]
        revisions=[{"event_id":"e1","revision_id":"r1","schema_version":"prospective-schedule-revision-v1"}]
        active,invalidated=M.exclude_revised_forecasts(rows,revisions)
        self.assertEqual([x["event_id"] for x in active],["e2"])
        self.assertEqual(invalidated,{"e1"})

    def test_stale_or_partial_espn_results_snapshot_is_rejected(self):
        base={"schema_version":"espn-upcoming-fixtures-v1","generated_at_utc":"2026-12-24T12:00:00Z",
              "failures":[],"odds_fields_read":False,"completed_matches":[]}
        self.assertTrue(M.validate_result_snapshot(base,"2026-12-24T12:01:00Z"))
        bad=dict(base);bad["failures"]=[{"league":"eng.1","error":"timeout"}]
        with self.assertRaises(ValueError):M.validate_result_snapshot(bad,"2026-12-24T12:01:00Z")
        with self.assertRaises(ValueError):M.validate_result_snapshot(base,"2026-12-24T12:16:00Z")
        bad=dict(base);bad["odds_fields_read"]=True
        with self.assertRaises(ValueError):M.validate_result_snapshot(bad,"2026-12-24T12:01:00Z")

    def test_settlement_workflow_is_manual_only_and_branch_restricted(self):
        source=open(".github/workflows/prospective-best-market-settlement-recording.yml",encoding="utf-8").read()
        self.assertIn("workflow_dispatch:",source)
        self.assertNotIn("schedule:",source)
        self.assertIn("contents: write",source)
        self.assertIn("cancel-in-progress: false",source)
        self.assertIn("research/best-market-intelligence-shadow-20261223",source)

if __name__=="__main__":unittest.main()
