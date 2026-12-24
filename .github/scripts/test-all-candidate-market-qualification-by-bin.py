#!/usr/bin/env python3
import gzip,json,os,tempfile,unittest
from importlib.machinery import SourceFileLoader
M=SourceFileLoader("bin_qualification",".github/scripts/evaluate-all-candidate-market-qualification-by-bin.py").load_module()
class Tests(unittest.TestCase):
 def ledger(self,rows):
  f=tempfile.NamedTemporaryFile(delete=False,suffix=".gz");f.close()
  with gzip.open(f.name,"wt",encoding="utf-8") as o:
   for r in rows:o.write(json.dumps(r)+"\n")
  self.addCleanup(lambda:os.path.exists(f.name) and os.unlink(f.name));return f.name
 def row(self,day,event,key,y,bin=10,lower=.8,edge=.3,selected=0):
  return {"event_id":event,"kickoff_utc":day+"T12:00:00Z","competition":"x","market_key":key,"reliability_bin":bin,"observed_label":y,"calibrated_probability":.9,"exact_side_prior_baseline":.5,"wilson_lower95":lower,"conservative_edge":edge,"qualification_status":"qualified","selected":selected}
 def test_same_day_batch_isolation(self):
  r=M.evaluate(self.ledger([self.row("2025-01-01","a","A",1),self.row("2025-01-01","b","A",1)]),min_prior=1,min_lower=0,min_lift=0)
  self.assertEqual(r["candidate_qualified_selected"],0)
 def test_market_bin_requires_own_prior_evidence(self):
  rows=[self.row("2025-01-01","a","A",1,bin=10),self.row("2025-01-02","b","A",1,bin=10),self.row("2025-01-03","c","A",1,bin=11)]
  r=M.evaluate(self.ledger(rows),min_prior=2,min_lower=0,min_lift=0)
  self.assertEqual(r["candidate_qualified_selected"],0)
 def test_market_bin_can_qualify_with_prior_evidence(self):
  rows=[self.row("2025-01-01","a","A",1),self.row("2025-01-02","b","A",1),self.row("2025-01-03","c","A",1)]
  r=M.evaluate(self.ledger(rows),min_prior=2,min_lower=0,min_lift=0)
  self.assertEqual(r["candidate_qualified_selected"],1)
 def test_alternative_candidate_selected(self):
  rows=[]
  for d in ["2025-01-01","2025-01-02"]:
   rows += [self.row(d,"hist"+d,"A",0,lower=.95,edge=.4),self.row(d,"hist"+d,"B",1,lower=.8,edge=.2)]
  rows += [self.row("2025-01-03","target","A",1,lower=.95,edge=.4,selected=1),self.row("2025-01-03","target","B",1,lower=.8,edge=.2)]
  r=M.evaluate(self.ledger(rows),min_prior=2,min_lower=0,min_lift=0)
  self.assertEqual(r["candidate_qualified_selected"],1);self.assertEqual(r["market_switches_vs_baseline"],1)
 def test_timezone_required(self):
  x=self.row("2025-01-01","a","A",1);x["kickoff_utc"]="2025-01-01T12:00:00"
  with self.assertRaises(ValueError):M.evaluate(self.ledger([x]))
if __name__=="__main__":unittest.main()
