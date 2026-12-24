#!/usr/bin/env python3
import gzip,json,os,tempfile,unittest
from importlib.machinery import SourceFileLoader
M=SourceFileLoader("qual",".github/scripts/evaluate-market-qualification-layer.py").load_module()
class Tests(unittest.TestCase):
 def ledger(self,rows):
  f=tempfile.NamedTemporaryFile(delete=False,suffix=".gz");f.close()
  with gzip.open(f.name,"wt",encoding="utf-8") as o:
   for r in rows:o.write(json.dumps(r)+"\n")
  self.addCleanup(lambda:os.path.exists(f.name) and os.unlink(f.name));return f.name
 def row(self,day,event,y=1,selected=1):
  return {"selected":selected,"kickoff_utc":day+"T12:00:00Z","event_id":event,"competition":"x","market_key":"TOTAL_U3.5","observed_label":y,"calibrated_probability":.9,"exact_side_prior_baseline":.7}
 def test_same_day_outcomes_not_used(self):
  r=M.evaluate(self.ledger([self.row("2025-01-01","a"),self.row("2025-01-01","b")]),min_prior=1)
  self.assertEqual(r["qualified_selected"],0)
 def test_prior_only_gate_can_qualify_later_pick(self):
  rows=[self.row("2025-01-%02d"%i,str(i)) for i in range(1,5)]
  r=M.evaluate(self.ledger(rows),min_prior=3,min_lower=0,min_lift=-1)
  self.assertEqual(r["baseline_selected"],4);self.assertEqual(r["qualified_selected"],1)
 def test_unselected_rows_ignored(self):
  r=M.evaluate(self.ledger([self.row("2025-01-01","a",selected=0)]))
  self.assertEqual(r["baseline_selected"],0)
 def test_bad_outcomes_do_not_pass(self):
  rows=[self.row("2025-02-%02d"%i,str(i),y=0) for i in range(1,5)]
  r=M.evaluate(self.ledger(rows),min_prior=1,min_lower=0,min_lift=-1)
  self.assertEqual(r["qualified_selected"],0)
if __name__=="__main__":unittest.main()
