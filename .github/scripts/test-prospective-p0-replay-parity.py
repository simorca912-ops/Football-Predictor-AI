#!/usr/bin/env python3
"""Cross-check prospective math against the frozen P0 research ledger implementation."""
import itertools, unittest
from importlib.machinery import SourceFileLoader

P0=SourceFileLoader("frozen_p0",".github/scripts/build-best-market-p0-ledger.py").load_module()
F=SourceFileLoader("prospective",".github/scripts/forecast-one-fixture-prospective.py").load_module()
S=SourceFileLoader("settlement",".github/scripts/settle-prospective-forecasts.py").load_module()

class FrozenP0ParityTests(unittest.TestCase):
    def test_all_34_market_probabilities_match_frozen_p0_grid(self):
        for lh,la in itertools.product((.15,.3,.75,1.0,1.7,2.4,3.5),repeat=2):
            expected=P0.markets(lh,la)
            actual=F.market_probabilities(lh,la)
            self.assertEqual(set(expected),set(actual))
            self.assertEqual(set(actual),set(F.MARKET_KEYS))
            for key in expected:
                self.assertAlmostEqual(expected[key],actual[key],places=14,msg=f"{key} at {lh},{la}")

    def test_all_34_market_outcomes_match_settlement_labels(self):
        for key in P0.markets(1.1,1.4):
            for home,away in itertools.product(range(8),repeat=2):
                self.assertEqual(P0.label(key,home,away),S.market_label(key,home,away),
                                 msg=f"{key} at score {home}-{away}")

    def test_goal_rate_calculation_matches_frozen_p0_formula(self):
        league=[]
        for i in range(1,41):
            league.append({"homeFT":(i%4)+1,"awayFT":(i%3)})
        home=[{"gf":2+(i%3),"ga":i%2} for i in range(10)]
        away=[{"gf":1+(i%2),"ga":i%4} for i in range(10)]
        avh=sum(x["homeFT"] for x in league)/len(league)
        ava=sum(x["awayFT"] for x in league)/len(league)
        mid=(avh+ava)/2
        expected_home=max(.15,min(3.5,avh*(.5*(sum(x["gf"] for x in home)/10)/mid+.5)*
                                  (.5*(sum(x["ga"] for x in away)/10)/mid+.5)))
        expected_away=max(.15,min(3.5,ava*(.5*(sum(x["gf"] for x in away)/10)/mid+.5)*
                                  (.5*(sum(x["ga"] for x in home)/10)/mid+.5)))
        actual=F.poisson_goal_rates(league,home,away)
        self.assertAlmostEqual(expected_home,actual[0],places=14)
        self.assertAlmostEqual(expected_away,actual[1],places=14)

if __name__=="__main__": unittest.main()
