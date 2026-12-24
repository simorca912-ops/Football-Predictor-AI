#!/usr/bin/env python3
import json, os, tempfile, unittest
from importlib.machinery import SourceFileLoader
M=SourceFileLoader("append_ledger",".github/scripts/append-prospective-ledger.py").load_module()

def record(event="e1",market="H_O0.5"):
    return {"schema_version":"prospective-market-forecast-v1","event_id":event,
            "kickoff_utc":"2026-12-26T12:00:00Z","forecasted_at_utc":"2026-12-24T12:00:00Z",
            "utc_date":"2026-12-26","competition":"eng.1","home_team_id":"h","away_team_id":"a",
            "status":"selected","selected_market":market,"selected_probability":.9,
            "candidate_count":34,"odds_used":False,
            "source_hashes":{"upcoming_fixtures_sha256":"abc","prior_candidate_ledger_sha256":"def"},
            "arm_a":{"status":"selected","selected_market":market},
            "arm_b":{"status":"selected","selected_market":market}}

class ImmutableLedgerTests(unittest.TestCase):
    def test_appends_and_skips_identical_duplicate(self):
        with tempfile.TemporaryDirectory() as d:
            p=os.path.join(d,"forecasts.jsonl")
            first=M.append_immutable(p,[record()],"event_id",M.validate_forecast)
            second=M.append_immutable(p,[record()],"event_id",M.validate_forecast)
            self.assertEqual(first["appended"],1)
            self.assertEqual(second["appended"],0)
            self.assertEqual(second["identical_duplicates_skipped"],1)
            self.assertEqual(len(M.read_jsonl(p)),1)
    def test_rejects_changed_forecast_for_existing_event(self):
        with tempfile.TemporaryDirectory() as d:
            p=os.path.join(d,"forecasts.jsonl")
            M.append_immutable(p,[record()],"event_id",M.validate_forecast)
            with self.assertRaises(ValueError):
                M.append_immutable(p,[record(market="A_U3.5")],"event_id",M.validate_forecast)
            self.assertEqual(len(M.read_jsonl(p)),1)
    def test_rejects_arm_b_market_switch(self):
        row=record();row["arm_b"]["selected_market"]="A_U3.5"
        with self.assertRaises(ValueError): M.validate_forecast(row)
    def test_rejects_arm_b_selection_when_arm_a_abstains(self):
        row=record();row["arm_a"]={"status":"abstain","selected_market":None}
        with self.assertRaises(ValueError): M.validate_forecast(row)
    def test_rejects_missing_provenance_or_odds(self):
        row=record();row["source_hashes"]={}
        with self.assertRaises(ValueError): M.validate_forecast(row)
        row=record();row["odds_used"]=True
        with self.assertRaises(ValueError): M.validate_forecast(row)
    def test_recording_workflow_is_manual_only_and_branch_restricted(self):
        path=".github/workflows/prospective-best-market-ledger-recording.yml"
        source=open(path,encoding="utf-8").read()
        self.assertIn("workflow_dispatch:",source)
        self.assertNotIn("schedule:",source)
        self.assertIn("contents: write",source)
        self.assertIn("cancel-in-progress: false",source)
        self.assertIn("research/best-market-intelligence-shadow-20261223",source)
        self.assertIn("--revision-ledger",source)

    def test_snapshot_collision_does_not_append_forecast(self):
        with tempfile.TemporaryDirectory() as d:
            ledger=os.path.join(d,"forecasts.jsonl");batch=os.path.join(d,"batch.json")
            snap=os.path.join(d,"snapshots")
            def write_batch(row):
                json.dump({"schema_version":"prospective-forecast-batch-v1","odds_used":False,"forecasts":[row]},open(batch,"w"))
            import subprocess,sys
            write_batch(record("e1"))
            cmd=[sys.executable,".github/scripts/append-prospective-ledger.py","--batch",batch,
                 "--ledger",ledger,"--revision-ledger",os.path.join(d,"revisions.jsonl"),"--snapshot-dir",snap,"--snapshot-at","2026-12-24T13:00:00Z"]
            subprocess.run(cmd,check=True,capture_output=True)
            write_batch(record("e2"))
            failed=subprocess.run(cmd,capture_output=True)
            self.assertNotEqual(failed.returncode,0)
            self.assertEqual(len(M.read_jsonl(ledger)),1)

    def test_kickoff_change_is_recorded_without_mutating_forecast(self):
        with tempfile.TemporaryDirectory() as d:
            ledger=os.path.join(d,"forecasts.jsonl")
            revisions=os.path.join(d,"revisions.jsonl")
            snap=os.path.join(d,"snapshots")
            original=record()
            M.append_immutable(ledger,[original],"event_id",M.validate_forecast)
            revised=record()
            revised["kickoff_utc"]="2026-12-27T12:00:00Z"
            revised["utc_date"]="2026-12-27"
            batch=os.path.join(d,"batch.json")
            json.dump({"schema_version":"prospective-forecast-batch-v1","odds_used":False,
                       "forecasts":[revised]},open(batch,"w"))
            import subprocess,sys
            subprocess.run([sys.executable,".github/scripts/append-prospective-ledger.py",
                            "--batch",batch,"--ledger",ledger,"--revision-ledger",revisions,
                            "--snapshot-dir",snap,"--snapshot-at","2026-12-24T13:00:00Z"],check=True,capture_output=True)
            self.assertEqual(M.read_jsonl(ledger),[original])
            rows=M.read_jsonl(revisions)
            self.assertEqual(len(rows),1)
            self.assertEqual(rows[0]["event_id"],"e1")
            self.assertTrue(rows[0]["six_hour_barrier_preserved"])
            self.assertFalse(rows[0]["forecast_bytes_changed"])
            subprocess.run([sys.executable,".github/scripts/append-prospective-ledger.py",
                            "--batch",batch,"--ledger",ledger,"--revision-ledger",revisions,
                            "--snapshot-dir",snap,"--snapshot-at","2026-12-24T13:10:00Z"],check=True,capture_output=True)
            self.assertEqual(len(M.read_jsonl(revisions)),1)
            self.assertEqual(M.read_jsonl(ledger),[original])

    def test_revision_conflict_is_detected_before_any_forecast_append(self):
        with tempfile.TemporaryDirectory() as d:
            ledger=os.path.join(d,"forecasts.jsonl")
            revisions=os.path.join(d,"revisions.jsonl")
            snap=os.path.join(d,"snapshots")
            original=record("e1")
            M.append_immutable(ledger,[original],"event_id",M.validate_forecast)
            revised=record("e1")
            revised["kickoff_utc"]="2026-12-27T12:00:00Z"
            revised["utc_date"]="2026-12-27"
            revision=M.make_schedule_revision(original,revised,"2026-12-24T13:00:00Z","batch-hash")
            conflicting=dict(revision)
            conflicting["revised_kickoff_utc"]="2026-12-28T12:00:00+00:00"
            with open(revisions,"w",encoding="utf-8") as out:
                out.write(M.canonical(conflicting)+"\\n")
            new_forecast=record("e2")
            batch=os.path.join(d,"batch.json")
            json.dump({"schema_version":"prospective-forecast-batch-v1","odds_used":False,
                       "forecasts":[revised,new_forecast]},open(batch,"w"))
            import subprocess,sys
            result=subprocess.run([sys.executable,".github/scripts/append-prospective-ledger.py",
                                   "--batch",batch,"--ledger",ledger,"--revision-ledger",revisions,
                                   "--snapshot-dir",snap,"--snapshot-at","2026-12-24T13:00:00Z"],
                                  capture_output=True)
            self.assertNotEqual(result.returncode,0)
            self.assertEqual([r["event_id"] for r in M.read_jsonl(ledger)],["e1"])

    def test_reschedule_inside_six_hour_barrier_is_marked_invalid(self):
        old=record()
        revised={"event_id":"e1","kickoff_utc":"2026-12-24T16:00:00Z"}
        row=M.make_schedule_revision(old,revised,"2026-12-24T13:00:00Z","source-hash")
        self.assertFalse(row["six_hour_barrier_preserved"])
        self.assertFalse(row["forecast_bytes_changed"])

    def test_snapshot_manifest_is_immutable_and_checksummed(self):
        with tempfile.TemporaryDirectory() as d:
            ledger=os.path.join(d,"forecasts.jsonl");batch=os.path.join(d,"batch.json")
            snap=os.path.join(d,"snapshots")
            json.dump({"schema_version":"prospective-forecast-batch-v1","odds_used":False,"forecasts":[record()]},open(batch,"w"))
            M.main # import guard only
            import subprocess,sys
            subprocess.run([sys.executable,".github/scripts/append-prospective-ledger.py",
                            "--batch",batch,"--ledger",ledger,"--revision-ledger",os.path.join(d,"revisions.jsonl"),"--snapshot-dir",snap,
                            "--snapshot-at","2026-12-24T13:00:00Z"],check=True,capture_output=True)
            names=os.listdir(snap)
            self.assertEqual(len(names),1)
            manifest=json.load(open(os.path.join(snap,names[0])))
            self.assertEqual(manifest["forecast_ledger_sha256"],M.digest(ledger))
            self.assertFalse(manifest["odds_used"])

if __name__=="__main__": unittest.main()
