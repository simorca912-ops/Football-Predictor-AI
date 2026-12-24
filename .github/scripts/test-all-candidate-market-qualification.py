#!/usr/bin/env python3
import gzip,json,os,tempfile,unittest
from importlib.machinery import SourceFileLoader
M=SourceFileLoader("candidate_qualification",".github/scripts/evaluate-all-candidate-market-qualification.py").load_module()

class Tests(unittest.TestCase):
 def ledger(self,rows):
  f=tempfile.NamedTemporaryFile(delete=False,suffix=".jsonl.gz");f.close()
  with gzip.open(f.name,"wt",encoding="utf-8") as out:
   for r in rows:out.write(json.dumps(r)+"\n")
  self.addCleanup(lambda:os.path.exists(f.name) and os.unlink(f.name));return f.name
 def row(self,day,event,key,y,p=.9,base=.5,lower=.8,edge=.3,selected=0):
  return {"event_id":event,"kickoff_utc":day+"T12:00:00Z","competition":"test",
          "market_key":key,"observed_label":y,"calibrated_probability":p,
          "exact_side_prior_baseline":base,"wilson_lower95":lower,
          "conservative_edge":edge,"qualification_status":"qualified","selected":selected}
 def test_same_utc_date_cannot_train_its_own_picks(self):
  rows=[self.row("2025-01-01","a","A",1),self.row("2025-01-01","b","A",1)]
  r=M.evaluate(self.ledger(rows),min_prior=1,min_lower=0,min_lift=0)
  self.assertEqual(r["candidate_qualified_selected"],0)
  self.assertEqual(r["eligible_fixtures"],2)
 def test_prior_opportunities_enable_later_qualification(self):
  rows=[self.row("2025-01-01","a","A",1),self.row("2025-01-02","b","A",1),
        self.row("2025-01-03","c","A",1)]
  r=M.evaluate(self.ledger(rows),min_prior=2,min_lower=0,min_lift=0)
  self.assertEqual(r["candidate_qualified_selected"],1)
 def test_qualified_alternative_can_replace_original_best_pick(self):
  rows=[]
  for d in ["2025-01-01","2025-01-02"]:
   rows += [self.row(d,"hist"+d,"A",0,p=.9,base=.5,lower=.95,edge=.4),
            self.row(d,"hist"+d,"B",1,p=.9,base=.5,lower=.80,edge=.2)]
  rows += [self.row("2025-01-03","target","A",1,p=.9,base=.5,lower=.95,edge=.4,selected=1),
           self.row("2025-01-03","target","B",1,p=.9,base=.5,lower=.80,edge=.2)]
  r=M.evaluate(self.ledger(rows),min_prior=2,min_lower=0,min_lift=0)
  self.assertEqual(r["candidate_qualified_selected"],1)
  self.assertEqual(r["market_switches_vs_baseline"],1)
  self.assertEqual(r["per_market"]["B"]["candidate_qualified"]["n"],1)
 def test_failed_base_candidates_are_not_admitted(self):
  x=self.row("2025-01-01","a","A",1);x["qualification_status"]="failed_frozen_selector_gates"
  r=M.evaluate(self.ledger([x]),min_prior=0,min_lower=0,min_lift=-1)
  self.assertEqual(r["candidate_qualified_selected"],0)
 def test_timezone_required(self):
  x=self.row("2025-01-01","a","A",1);x["kickoff_utc"]="2025-01-01T12:00:00"
  with self.assertRaises(ValueError):M.evaluate(self.ledger([x]))
if __name__=="__main__":unittest.main()
