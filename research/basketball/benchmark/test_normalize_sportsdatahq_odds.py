import csv, json, subprocess, sys, tempfile, unittest
from pathlib import Path
SCRIPT=Path(__file__).with_name("normalize_sportsdatahq_odds.py")
class AdapterTests(unittest.TestCase):
 def run_adapter(self, games, odds):
  td=tempfile.TemporaryDirectory(); root=Path(td.name)
  gp,op,out,audit=[root/n for n in ("games.csv","odds.csv","out.csv","audit.json")]
  line_out=root/"out_lines.csv"
  for path,rows in ((gp,games),(op,odds)):
   with path.open("w",newline="") as f:
    w=csv.DictWriter(f,fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
  r=subprocess.run([sys.executable,str(SCRIPT),"--games",str(gp),"--odds",str(op),"--output",str(out),"--audit",str(audit)],capture_output=True,text=True)
  data=json.loads(audit.read_text())
  if out.exists():
   with out.open(newline="") as stream: rows=list(csv.DictReader(stream))
  else: rows=[]
  if line_out.exists():
   with line_out.open(newline="") as stream: lines=list(csv.DictReader(stream))
  else: lines=[]
  td.cleanup(); return r.returncode,data,rows,lines
 def fixtures(self):
  g=[{"game_id":"r1","season":"2025","season_type":"2","starts_at":"2025-01-01T18:00:00Z"},
     {"game_id":"p1","season":"2025","season_type":"3","starts_at":"2025-01-02T18:00:00Z"}]
  base={"game_id":"r1","bookmaker":"BookA","snapshot_type":"snapshot","captured_at":"2025-01-01T17:00:00Z","minutes_before_start":"60","total":"220.5","total_over_odds":"-110","total_under_odds":"-110"}
  o=[base,{**base,"snapshot_type":"closing","captured_at":"","minutes_before_start":"5"},
     {**base,"snapshot_type":"opening","captured_at":"","minutes_before_start":""},
     {**base,"game_id":"p1","captured_at":"2025-01-02T17:00:00Z"}]
  return g,o
 def test_only_regular_season_t60_snapshots_and_paired_prices(self):
  c,a,r,lines=self.run_adapter(*self.fixtures()); self.assertEqual(c,0); self.assertEqual(len(r),2); self.assertEqual(len(lines),1)
  self.assertEqual({x["selection"] for x in r},{"over","under"})
  self.assertEqual(a["playoff_or_other_games_excluded"],1); self.assertEqual(a["opening_and_closing_rows_excluded"],2)
 def test_snapshot_after_t60_rejected(self):
  g,o=self.fixtures(); o[0]["captured_at"]="2025-01-01T17:01:00Z"
  c,a,r,lines=self.run_adapter(g,o); self.assertEqual(c,2); self.assertEqual(r,[]); self.assertEqual(lines,[])
 def test_missing_under_price_rejected(self):
  g,o=self.fixtures(); o[0]["total_under_odds"]=""
  c,a,r,lines=self.run_adapter(g,o); self.assertEqual(c,0); self.assertEqual(r,[])
  self.assertEqual(a["snapshot_rows_missing_under_price"],1)
  self.assertEqual(len(lines),1); self.assertEqual(lines[0]["has_paired_ou_prices"],"False")
  self.assertEqual(a["status"],"LINE_ONLY_NO_T60_OU_PRICES")
 def test_missing_snapshot_timestamp_rejected(self):
  g,o=self.fixtures(); o[0]["captured_at"]=""
  c,a,r,lines=self.run_adapter(g,o); self.assertEqual(c,2); self.assertEqual(r,[]); self.assertEqual(lines,[])
  self.assertEqual(a["snapshot_rows_missing_captured_at"],1)
 def test_snapshot_with_line_but_no_either_ou_price_is_line_only(self):
  g,o=self.fixtures(); o[0]["total_over_odds"]=""; o[0]["total_under_odds"]=""
  c,a,r,lines=self.run_adapter(g,o)
  self.assertEqual(c,0); self.assertEqual(len(lines),1); self.assertEqual(r,[])
  self.assertEqual(a["t60_line_games"],1); self.assertEqual(a["eligible_price_games"],0)
  self.assertEqual(a["status"],"LINE_ONLY_NO_T60_OU_PRICES")
if __name__=="__main__": unittest.main()
