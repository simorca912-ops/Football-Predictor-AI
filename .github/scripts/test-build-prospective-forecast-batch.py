#!/usr/bin/env python3
import datetime as dt, gzip, json, os, tempfile, unittest
from importlib.machinery import SourceFileLoader
M=SourceFileLoader("prospective_batch",".github/scripts/build-prospective-forecast-batch.py").load_module()
UTC=dt.timezone.utc

class BatchTests(unittest.TestCase):
    def test_build_batch_records_skip_and_abstention_without_odds(self):
        with tempfile.TemporaryDirectory() as d:
            fixtures=os.path.join(d,"upcoming.json")
            scores=os.path.join(d,"scores.json")
            ledger=os.path.join(d,"ledger.jsonl.gz")
            json.dump({"schema_version":"espn-upcoming-fixtures-v1","generated_at_utc":"2026-12-24T12:00:00Z","failures":[],"odds_fields_read":False,"fixtures":[
                {"eventId":"soon","date":"2026-12-24T17:00:00Z","league":"eng.1","homeTeamId":"h","awayTeamId":"a"},
                {"eventId":"later","date":"2026-12-25T18:00:00Z","league":"eng.1","homeTeamId":"h","awayTeamId":"a"}]},open(fixtures,"w"))
            matches=[]
            for i in range(1,31):
                matches.append({"eventId":str(i),"date":f"2026-12-{i:02d}T12:00:00Z","league":"eng.1",
                                "homeTeamId":"h" if i%2 else "x","awayTeamId":"a" if i%2 else "y",
                                "homeFT":2,"awayFT":0})
            json.dump({"matches":matches},open(scores,"w"))
            with open(fixtures,encoding="utf-8") as source: upcoming=json.load(source)
            upcoming["completed_matches"]=[dict(matches[22])]
            with open(fixtures,"w",encoding="utf-8") as target: json.dump(upcoming,target)
            with gzip.open(ledger,"wt",encoding="utf-8") as f: pass
            result=M.build_batch(fixtures,[scores],ledger,"2026-12-24T12:00:00Z")
            self.assertEqual(result["skipped_count"],1)
            self.assertEqual(result["forecast_count"],1)
            self.assertEqual(result["forecasts"][0]["status"],"skipped")
            self.assertFalse(result["odds_used"])
            ledger_out=os.path.join(d,"forecast-ledger.jsonl")
            first=M.append_forecast_jsonl(ledger_out,result["forecasts"])
            second=M.append_forecast_jsonl(ledger_out,result["forecasts"])
            self.assertEqual(first["appended"],1)
            self.assertEqual(second["appended"],0)
            self.assertEqual(second["existing_event_ids_skipped"],1)
            self.assertEqual(len(open(ledger_out,encoding="utf-8").readlines()),1)
    def test_any_previously_rescheduled_event_is_permanently_excluded(self):
        with tempfile.TemporaryDirectory() as d:
            fixtures=os.path.join(d,"upcoming.json")
            scores=os.path.join(d,"scores.json")
            ledger=os.path.join(d,"ledger.jsonl.gz")
            revisions=os.path.join(d,"revisions.jsonl")
            json.dump({"schema_version":"espn-upcoming-fixtures-v1",
                       "generated_at_utc":"2026-12-24T12:00:00Z","failures":[],
                       "odds_fields_read":False,"fixtures":[
                         {"eventId":"moved","date":"2026-12-27T18:00:00Z","league":"eng.1",
                          "homeTeamId":"h","awayTeamId":"a"},
                         {"eventId":"stable","date":"2026-12-27T19:00:00Z","league":"eng.1",
                          "homeTeamId":"h","awayTeamId":"a"}]},open(fixtures,"w"))
            json.dump({"matches":[]},open(scores,"w"))
            with gzip.open(ledger,"wt",encoding="utf-8") as f: pass
            revision={"schema_version":"prospective-schedule-revision-v1",
                      "event_id":"moved","revision_id":"revision-1"}
            with open(revisions,"w",encoding="utf-8") as f:
                f.write(json.dumps(revision)+"\\n")
            result=M.build_batch(fixtures,[scores],ledger,"2026-12-24T12:01:00Z",revisions)
            moved=next(x for x in result["forecasts"] if x["event_id"]=="moved")
            self.assertEqual(moved["status"],"skipped")
            self.assertEqual(moved["reason"],"previously_rescheduled_event_permanently_excluded")
            self.assertFalse(moved["odds_used"])
            self.assertEqual(result["forecast_count"],0)

    def test_score_deduplication_normalizes_equivalent_utc_timestamps(self):
        with tempfile.TemporaryDirectory() as d:
            p=os.path.join(d,"scores.json")
            row={"eventId":"dup","date":"2026-12-20T12:00:00Z","league":"eng.1",
                 "homeTeamId":"h","awayTeamId":"a","homeFT":2,"awayFT":1}
            json.dump({"matches":[row]},open(p,"w"))
            extra=dict(row);extra["date"]="2026-12-20T12:00:00+00:00"
            self.assertEqual(len(M.load_scores([p],[extra])),1)
    def test_conflicting_duplicate_score_event_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            p=os.path.join(d,"scores.json")
            row={"eventId":"dup","date":"2026-12-20T12:00:00Z","league":"eng.1",
                 "homeTeamId":"h","awayTeamId":"a","homeFT":2,"awayFT":1}
            json.dump({"matches":[row]},open(p,"w"))
            extra=dict(row);extra["homeFT"]=3
            with self.assertRaises(ValueError): M.load_scores([p],[extra])

    def test_forecast_cannot_precede_completed_source_snapshot(self):
        with tempfile.TemporaryDirectory() as d:
            fixtures=os.path.join(d,"upcoming.json")
            json.dump({"schema_version":"espn-upcoming-fixtures-v1",
                       "generated_at_utc":"2026-12-24T13:00:00Z","failures":[],"odds_fields_read":False,"fixtures":[]},open(fixtures,"w"))
            with self.assertRaises(ValueError):
                M.build_batch(fixtures,[],"unused-ledger","2026-12-24T12:59:59Z")
    def test_partial_espn_snapshot_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            fixtures=os.path.join(d,"upcoming.json")
            json.dump({"schema_version":"espn-upcoming-fixtures-v1",
                       "generated_at_utc":"2026-12-24T12:00:00Z",
                       "failures":[{"league":"eng.1","error":"timeout"}],
                       "odds_fields_read":False,"fixtures":[]},open(fixtures,"w"))
            with self.assertRaises(ValueError):
                M.build_batch(fixtures,[],"unused-ledger","2026-12-24T12:01:00Z")
    def test_stale_espn_snapshot_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            fixtures=os.path.join(d,"upcoming.json")
            json.dump({"schema_version":"espn-upcoming-fixtures-v1",
                       "generated_at_utc":"2026-12-24T12:00:00Z",
                       "failures":[],"odds_fields_read":False,"fixtures":[]},open(fixtures,"w"))
            with self.assertRaises(ValueError):
                M.build_batch(fixtures,[],"unused-ledger","2026-12-24T12:16:00Z")

    def test_timezone_is_mandatory(self):
        with self.assertRaises(ValueError):
            M.build_batch("missing",[],"missing","2026-12-24T12:00:00")

if __name__=="__main__": unittest.main()
