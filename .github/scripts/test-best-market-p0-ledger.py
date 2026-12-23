import runpy,unittest
m=runpy.run_path(".github/scripts/build-best-market-p0-ledger.py")
class Tests(unittest.TestCase):
 def test_34_markets(self):self.assertEqual(len(m["markets"](1.4,1.1)),34)
 def test_total_labels(self):self.assertEqual(m["label"]("TOTAL_O2.5",2,1),1);self.assertEqual(m["label"]("TOTAL_U2.5",2,1),0)
 def test_btts(self):self.assertEqual(m["label"]("BTTS_YES",1,0),0);self.assertEqual(m["label"]("BTTS_NO",1,0),1)
 def test_wilson(self):
  lo,hi=m["wilson"](80,100);self.assertLess(lo,.8);self.assertGreater(hi,.8)
if __name__=="__main__":unittest.main()
