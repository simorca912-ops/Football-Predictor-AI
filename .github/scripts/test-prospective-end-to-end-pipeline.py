#!/usr/bin/env python3
"""End-to-end isolated test for forecast recording, ESPN settlement, manifests and fail-closed behavior."""
import hashlib, json, os, subprocess, sys, tempfile, unittest

PY=sys.executable
APPEND_FORECAST=".github/scripts/append-prospective-ledger.py"
APPEND_SETTLEMENT=".github/scripts/append-prospective-settlements.py"

def run(args):
    return subprocess.run([PY,*args],capture_output=True,text=True)

def sha(path):
    h=hashlib.sha256()
    with open(path,"rb") as f:
        for b in iter(lambda:f.read(1024*1024),b""): h.update(b)
    return h.hexdigest()

def fixture_record():
    return {
      "schema_version":"prospective-market-forecast-v1","event_id":"e2e-001",
      "kickoff_utc":"2026-12-23T12:00:00Z","forecasted_at_utc":"2026-12-23T05:00:00Z",
      "utc_date":"2026-12-23","competition":"eng.1","home_team_id":"home-1","away_team_id":"away-1",
      "status":"selected","selected_market":"1X2_HOME","selected_probability":0.8,
      "candidate_count":34,"odds_used":False,
      "source_hashes":{"upcoming_fixtures_sha256":"upcoming-hash","prior_candidate_ledger_sha256":"prior-hash"},
      "arm_a":{"status":"selected","selected_market":"1X2_HOME","selected_probability":0.8},
      "arm_b":{"status":"abstain","selected_market":None,"selected_probability":None}
    }

def read_jsonl(path):
    if not os.path.exists(path): return []
    with open(path,encoding="utf-8") as f:
        return [json.loads(x) for x in f if x.strip()]

class ProspectiveEndToEndTests(unittest.TestCase):
    def test_record_settle_manifest_idempotency_and_fail_closed(self):
        with tempfile.TemporaryDirectory() as d:
            ledger=os.path.join(d,"forecasts.jsonl")
            revisions=os.path.join(d,"revisions.jsonl")
            forecast_snaps=os.path.join(d,"forecast-snapshots")
            batch=os.path.join(d,"batch.json")
            row=fixture_record()
            with open(batch,"w",encoding="utf-8") as f:
                json.dump({"schema_version":"prospective-forecast-batch-v1","odds_used":False,
                           "forecasts":[row]},f)
            recorded=run([APPEND_FORECAST,"--batch",batch,"--ledger",ledger,
                          "--revision-ledger",revisions,"--snapshot-dir",forecast_snaps,
                          "--snapshot-at","2026-12-23T05:01:00Z"])
            self.assertEqual(recorded.returncode,0,recorded.stderr+recorded.stdout)
            saved=read_jsonl(ledger)
            self.assertEqual(len(saved),1)
            self.assertEqual(saved[0],row)
            fmanifests=os.listdir(forecast_snaps)
            self.assertEqual(len(fmanifests),1)
            fm=json.load(open(os.path.join(forecast_snaps,fmanifests[0]),encoding="utf-8"))
            self.assertEqual(fm["forecast_ledger_sha256"],sha(ledger))
            self.assertEqual(fm["new_forecasts_in_snapshot"],1)

            results=os.path.join(d,"results.json")
            def write_results(generated,failures=None):
                payload={"schema_version":"espn-upcoming-fixtures-v1","generated_at_utc":generated,
                         "failures":failures or [],"odds_fields_read":False,
                         "completed_matches":[{"eventId":"e2e-001","date":"2026-12-23T12:00:00Z",
                           "league":"eng.1","homeTeamId":"home-1","awayTeamId":"away-1",
                           "homeFT":2,"awayFT":0,"status":"STATUS_FINAL","completed":True}]}
                with open(results,"w",encoding="utf-8") as f: json.dump(payload,f)

            settlements=os.path.join(d,"settlements.jsonl")
            settlement_snaps=os.path.join(d,"settlement-snapshots")
            common=["--forecasts",ledger,"--results",results,"--revisions",revisions,
                    "--ledger",settlements,"--snapshot-dir",settlement_snaps]
            write_results("2026-12-24T12:00:00Z")
            settled=run([APPEND_SETTLEMENT,*common,"--snapshot-at","2026-12-24T12:01:00Z"])
            self.assertEqual(settled.returncode,0,settled.stderr+settled.stdout)
            rows=read_jsonl(settlements)
            self.assertEqual(len(rows),2)
            by_arm={x["arm"]:x for x in rows}
            self.assertEqual(by_arm["ARM_A"]["observed_label"],1)
            self.assertEqual(by_arm["ARM_A"]["market_key"],"1X2_HOME")
            self.assertIsNone(by_arm["ARM_B"]["observed_label"])
            self.assertEqual(by_arm["ARM_B"]["forecast_status"],"abstain")
            smanifests=os.listdir(settlement_snaps)
            self.assertEqual(len(smanifests),1)
            sm=json.load(open(os.path.join(settlement_snaps,smanifests[0]),encoding="utf-8"))
            self.assertEqual(sm["settlement_ledger_sha256"],sha(settlements))
            self.assertEqual(sm["forecast_ledger_sha256"],sha(ledger))
            self.assertEqual(sm["new_records_in_snapshot"],2)

            before=open(settlements,"rb").read()
            write_results("2026-12-24T12:02:00Z")
            repeated=run([APPEND_SETTLEMENT,*common,"--snapshot-at","2026-12-24T12:03:00Z"])
            self.assertEqual(repeated.returncode,0,repeated.stderr+repeated.stdout)
            self.assertEqual(open(settlements,"rb").read(),before)
            self.assertEqual(len(os.listdir(settlement_snaps)),1)

            write_results("2026-12-24T11:00:00Z")
            stale=run([APPEND_SETTLEMENT,*common,"--snapshot-at","2026-12-24T12:00:00Z"])
            self.assertNotEqual(stale.returncode,0)
            self.assertEqual(open(settlements,"rb").read(),before)

            write_results("2026-12-24T12:04:00Z",[{"league":"eng.1","error":"timeout"}])
            partial=run([APPEND_SETTLEMENT,*common,"--snapshot-at","2026-12-24T12:05:00Z"])
            self.assertNotEqual(partial.returncode,0)
            self.assertEqual(open(settlements,"rb").read(),before)

    def test_rescheduled_fixture_is_excluded_from_normal_settlement(self):
        with tempfile.TemporaryDirectory() as d:
            ledger=os.path.join(d,"forecasts.jsonl")
            revisions=os.path.join(d,"revisions.jsonl")
            forecast_snaps=os.path.join(d,"forecast-snapshots")
            batch=os.path.join(d,"batch.json")
            original=fixture_record()
            with open(batch,"w",encoding="utf-8") as f:
                json.dump({"schema_version":"prospective-forecast-batch-v1","odds_used":False,"forecasts":[original]},f)
            first=run([APPEND_FORECAST,"--batch",batch,"--ledger",ledger,
                       "--revision-ledger",revisions,"--snapshot-dir",forecast_snaps,
                       "--snapshot-at","2026-12-23T05:01:00Z"])
            self.assertEqual(first.returncode,0,first.stderr+first.stdout)

            revised=dict(original)
            revised["kickoff_utc"]="2026-12-27T12:00:00Z"
            revised["utc_date"]="2026-12-27"
            with open(batch,"w",encoding="utf-8") as f:
                json.dump({"schema_version":"prospective-forecast-batch-v1","odds_used":False,"forecasts":[revised]},f)
            reschedule=run([APPEND_FORECAST,"--batch",batch,"--ledger",ledger,
                            "--revision-ledger",revisions,"--snapshot-dir",forecast_snaps,
                            "--snapshot-at","2026-12-24T12:00:00Z"])
            self.assertEqual(reschedule.returncode,0,reschedule.stderr+reschedule.stdout)
            self.assertEqual(read_jsonl(ledger),[original])
            revision_rows=read_jsonl(revisions)
            self.assertEqual(len(revision_rows),1)
            self.assertTrue(revision_rows[0]["six_hour_barrier_preserved"])
            self.assertFalse(revision_rows[0]["forecast_bytes_changed"])

            results=os.path.join(d,"results.json")
            payload={"schema_version":"espn-upcoming-fixtures-v1","generated_at_utc":"2026-12-28T12:00:00Z",
                     "failures":[],"odds_fields_read":False,
                     "completed_matches":[{"eventId":"e2e-001","date":"2026-12-27T12:00:00Z",
                       "league":"eng.1","homeTeamId":"home-1","awayTeamId":"away-1",
                       "homeFT":2,"awayFT":0,"status":"STATUS_FINAL","completed":True}]}
            with open(results,"w",encoding="utf-8") as f: json.dump(payload,f)
            settlements=os.path.join(d,"settlements.jsonl")
            settlement_snaps=os.path.join(d,"settlement-snapshots")
            settled=run([APPEND_SETTLEMENT,"--forecasts",ledger,"--results",results,
                         "--revisions",revisions,"--ledger",settlements,
                         "--snapshot-dir",settlement_snaps,"--snapshot-at","2026-12-28T12:01:00Z"])
            self.assertEqual(settled.returncode,0,settled.stderr+settled.stdout)
            summary=json.loads(settled.stdout)
            self.assertEqual(summary["settler_summary"]["schedule_revision_events_skipped"],1)
            self.assertEqual(read_jsonl(settlements),[])
            self.assertFalse(os.path.exists(settlement_snaps))

if __name__=="__main__": unittest.main()
