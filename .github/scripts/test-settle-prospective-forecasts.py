#!/usr/bin/env python3
import json, os, tempfile, unittest
from importlib.machinery import SourceFileLoader
M=SourceFileLoader("settle_forecasts",".github/scripts/settle-prospective-forecasts.py").load_module()

class SettlementTests(unittest.TestCase):
    def test_market_labels_match_frozen_catalogue(self):
        self.assertEqual(M.market_label("1X2_HOME",2,1),1)
        self.assertEqual(M.market_label("DC_X2",2,1),0)
        self.assertEqual(M.market_label("TOTAL_U2.5",2,1),0)
        self.assertEqual(M.market_label("H_O0.5",1,0),1)
        self.assertEqual(M.market_label("BTTS_NO",0,2),1)
    def test_settles_both_arms_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as d:
            forecasts=os.path.join(d,"forecasts.jsonl")
            results=os.path.join(d,"results.json")
            output=os.path.join(d,"settled.jsonl")
            row={"event_id":"e1","kickoff_utc":"2026-12-23T12:00:00Z",
                 "forecasted_at_utc":"2026-12-23T05:00:00Z","competition":"eng.1",
                 "home_team_id":"h","away_team_id":"a",
                 "arm_a":{"status":"selected","selected_market":"1X2_HOME","selected_probability":.8},
                 "arm_b":{"status":"abstain","selected_market":None}}
            with open(forecasts,"w") as f:f.write(json.dumps(row)+"\n")
            with open(results,"w") as f:json.dump({"completed_matches":[
                {"eventId":"e1","date":"2026-12-23T12:00:00Z","league":"eng.1","homeTeamId":"h","awayTeamId":"a",
                 "homeFT":2,"awayFT":0,"completed":True}]},f)
            first=M.settle(forecasts,results,output,"2026-12-24T12:00:00Z")
            second=M.settle(forecasts,results,output,"2026-12-24T12:00:00Z")
            self.assertEqual(first["new_settlements"],2)
            self.assertEqual(second["new_settlements"],0)
            rows=[json.loads(x) for x in open(output)]
            self.assertEqual(rows[0]["observed_label"],1)
            self.assertIsNone(rows[1]["observed_label"])
    def test_rejects_non_final_result_even_inside_completed_matches(self):
        with tempfile.TemporaryDirectory() as d:
            forecasts=os.path.join(d,"f.jsonl");results=os.path.join(d,"r.json")
            row={"event_id":"x","kickoff_utc":"2026-12-23T12:00:00Z","forecasted_at_utc":"2026-12-23T05:00:00Z","competition":"eng.1","home_team_id":"h","away_team_id":"a"}
            with open(forecasts,"w") as f:f.write(json.dumps(row)+"\\n")
            result={"eventId":"x","date":"2026-12-23T12:00:00Z","league":"eng.1","homeTeamId":"h","awayTeamId":"a","homeFT":1,"awayFT":0,"completed":False}
            with open(results,"w") as f:json.dump({"completed_matches":[result]},f)
            with self.assertRaises(ValueError):M.settle(forecasts,results,os.path.join(d,"o"),"2026-12-24T00:00:00Z")
    def test_rejects_duplicate_result_event_ids(self):
        with tempfile.TemporaryDirectory() as d:
            forecasts=os.path.join(d,"f.jsonl");results=os.path.join(d,"r.json")
            row={"event_id":"x","kickoff_utc":"2026-12-23T12:00:00Z","forecasted_at_utc":"2026-12-23T05:00:00Z","competition":"eng.1","home_team_id":"h","away_team_id":"a"}
            result={"eventId":"x","date":"2026-12-23T12:00:00Z","league":"eng.1","homeTeamId":"h","awayTeamId":"a","homeFT":1,"awayFT":0,"completed":True}
            with open(forecasts,"w") as f:f.write(json.dumps(row)+"\\n")
            with open(results,"w") as f:json.dump({"completed_matches":[result,result]},f)
            with self.assertRaises(ValueError):M.settle(forecasts,results,os.path.join(d,"o"),"2026-12-24T00:00:00Z")
    def test_rejects_negative_final_score(self):
        with tempfile.TemporaryDirectory() as d:
            forecasts=os.path.join(d,"f.jsonl");results=os.path.join(d,"r.json")
            row={"event_id":"x","kickoff_utc":"2026-12-23T12:00:00Z","forecasted_at_utc":"2026-12-23T05:00:00Z","competition":"eng.1","home_team_id":"h","away_team_id":"a"}
            result={"eventId":"x","date":"2026-12-23T12:00:00Z","league":"eng.1","homeTeamId":"h","awayTeamId":"a","homeFT":-1,"awayFT":0,"completed":True}
            with open(forecasts,"w") as f:f.write(json.dumps(row)+"\\n")
            with open(results,"w") as f:json.dump({"completed_matches":[result]},f)
            with self.assertRaises(ValueError):M.settle(forecasts,results,os.path.join(d,"o"),"2026-12-24T00:00:00Z")

    def test_rejects_wrong_team_identity(self):
        with tempfile.TemporaryDirectory() as d:
            forecasts=os.path.join(d,"f.jsonl");results=os.path.join(d,"r.json")
            with open(forecasts,"w") as f:f.write(json.dumps({"event_id":"x","kickoff_utc":"2026-12-23T12:00:00Z","forecasted_at_utc":"2026-12-23T05:00:00Z","competition":"x","home_team_id":"h","away_team_id":"a"})+"\n")
            with open(results,"w") as f:json.dump({"completed_matches":[{"eventId":"x","date":"2026-12-23T12:00:00Z","league":"x","homeTeamId":"bad","awayTeamId":"a","homeFT":1,"awayFT":0,"completed":True}]},f)
            with self.assertRaises(ValueError):M.settle(forecasts,results,os.path.join(d,"o"),"2026-12-24T00:00:00Z")

    def test_rejects_wrong_competition_identity(self):
        with tempfile.TemporaryDirectory() as d:
            forecasts=os.path.join(d,"f.jsonl");results=os.path.join(d,"r.json")
            row={"event_id":"x","kickoff_utc":"2026-12-23T12:00:00Z","forecasted_at_utc":"2026-12-23T05:00:00Z","competition":"eng.1","home_team_id":"h","away_team_id":"a"}
            with open(forecasts,"w") as f:f.write(json.dumps(row)+"\n")
            with open(results,"w") as f:json.dump({"completed_matches":[{"eventId":"x","date":"2026-12-23T12:00:00Z","league":"eng.2","homeTeamId":"h","awayTeamId":"a","homeFT":1,"awayFT":0}]},f)
            with self.assertRaises(ValueError):M.settle(forecasts,results,os.path.join(d,"o"),"2026-12-24T00:00:00Z")

if __name__=="__main__":unittest.main()
