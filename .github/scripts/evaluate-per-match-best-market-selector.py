#!/usr/bin/env python3
"""Evaluate a frozen per-match best-market selector on standardized OOS candidate rows.

Input CSV columns:
fixture_id,kickoff_utc,competition,market_key,family,side,
probability,lower95,baseline_hit,label
One row per fixture x candidate market-side. Probabilities are in [0,1].
Rows must already be OOS, pre-kickoff safe, identity-checked and calibrated
using development-only data. This script never fits or tunes a model.
"""
import argparse, csv, json, math, statistics
from collections import Counter, defaultdict

MIN_P = 0.70
MIN_LOWER = 0.65
MIN_EDGE = 0.02

def wilson(k, n):
    if not n: return [None, None]
    z=1.959963984540054; ph=k/n; den=1+z*z/n
    centre=(ph+z*z/(2*n))/den
    half=z*math.sqrt(ph*(1-ph)/n+z*z/(4*n*n))/den
    return [round(centre-half,6),round(centre+half,6)]

def logloss(y,p):
    p=min(1-1e-12,max(1e-12,p))
    return -(y*math.log(p)+(1-y)*math.log(1-p))

def ece(rows, bins=10):
    n=len(rows)
    if not n:return None
    total=0.0
    for b in range(bins):
        lo=b/bins;hi=(b+1)/bins
        part=[r for r in rows if lo<=r["probability"]<(hi if b<bins-1 else hi+1e-12)]
        if part:
            total += len(part)/n*abs(statistics.mean(x["label"] for x in part)-statistics.mean(x["probability"] for x in part))
    return round(total,6)

def metrics(rows):
    if not rows:return {"n":0}
    n=len(rows); hits=sum(r["label"] for r in rows)
    acc=hits/n
    brier=statistics.mean((r["probability"]-r["label"])**2 for r in rows)
    ll=statistics.mean(logloss(r["label"],r["probability"]) for r in rows)
    # A selected market-side is the event being evaluated. The prior-only
    # expected hit-rate baseline is mean(p_hit), not a 0.5 classifier.
    base_acc=statistics.mean(r["baseline_hit"] for r in rows)
    base_brier=statistics.mean((r["baseline_hit"]-r["label"])**2 for r in rows)
    base_ll=statistics.mean(logloss(r["label"],r["baseline_hit"]) for r in rows)
    return {"n":n,"accuracy":round(acc,6),"accuracy_ci95_wilson":wilson(hits,n),
      "selected_market_baseline_expected_accuracy":round(base_acc,6),
      "accuracy_lift_pp":round((acc-base_acc)*100,4),
      "brier":round(brier,6),"baseline_brier":round(base_brier,6),
      "brier_skill":round(1-brier/base_brier,6) if base_brier else None,
      "logloss":round(ll,6),"baseline_logloss":round(base_ll,6),
      "logloss_skill":round(1-ll/base_ll,6) if base_ll else None,
      "ece10":ece(rows)}

def read_rows(path):
    out=[]
    with open(path,newline="",encoding="utf-8") as f:
        for line,r in enumerate(csv.DictReader(f),2):
            try:
                x={"fixture_id":r["fixture_id"],"kickoff_utc":r["kickoff_utc"],
                   "competition":r["competition"],"market_key":r["market_key"],
                   "family":r["family"],"side":r["side"],
                   "probability":float(r["probability"]),"lower95":float(r["lower95"]),
                   "baseline_hit":float(r["baseline_hit"]),"label":int(r["label"])}
            except Exception as e: raise ValueError(f"Invalid row {line}: {e}")
            for k in ("probability","lower95","baseline_hit"):
                if not 0<=x[k]<=1: raise ValueError(f"Out-of-range {k} at row {line}")
            if x["label"] not in (0,1): raise ValueError(f"Label must be 0/1 at row {line}")
            if not x["fixture_id"] or not x["market_key"] or not x["side"]:
                raise ValueError(f"Missing fixture/market/side identity at row {line}")
            out.append(x)
    return out

def select(rows):
    by_fixture=defaultdict(list)
    for r in rows: by_fixture[r["fixture_id"]].append(r)
    picks=[]
    for fid,candidates in by_fixture.items():
        keys=[(x["market_key"],x["side"]) for x in candidates]
        if len(keys)!=len(set(keys)): raise ValueError(f"Duplicate candidate for fixture {fid}")
        eligible=[x for x in candidates if x["probability"]>=MIN_P
                  and x["lower95"]>=MIN_LOWER
                  and x["lower95"]-x["baseline_hit"]>=MIN_EDGE]
        if eligible:
            best=sorted(eligible,key=lambda x:(-x["lower95"],
                -(x["lower95"]-x["baseline_hit"]),x["market_key"],x["side"]))[0]
            picks.append(best)
    return picks,len(by_fixture)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("input_csv")
    ap.add_argument("--output",default="selector-report.json")
    args=ap.parse_args()
    rows=read_rows(args.input_csv)
    picks,total=select(rows)
    by_market=defaultdict(list); by_family=defaultdict(list); by_comp=defaultdict(list)
    for r in picks:
        by_market[r["market_key"]].append(r);by_family[r["family"]].append(r);by_comp[r["competition"]].append(r)
    report={"protocol":"per-match-best-market-selector-v1","thresholds":{
      "probability_min":MIN_P,"lower95_min":MIN_LOWER,"conservative_edge_min":MIN_EDGE},
      "candidate_rows":len(rows),"fixtures":total,"selected":len(picks),
      "coverage":round(len(picks)/total,6) if total else None,
      "abstentions":total-len(picks),"overall":metrics(picks),
      "market_breakdown":{k:metrics(v) for k,v in sorted(by_market.items())},
      "family_breakdown":{k:metrics(v) for k,v in sorted(by_family.items())},
      "competition_breakdown":{k:metrics(v) for k,v in sorted(by_comp.items())},
      "selection_counts":dict(Counter(r["market_key"] for r in picks)),
      "warning":"Descriptive metrics only. Confirmation gates require date-cluster bootstrap and multiplicity-adjusted inference; do not approve from raw accuracy."}
    with open(args.output,"w",encoding="utf-8") as f:json.dump(report,f,indent=2)
    print(json.dumps(report,indent=2))

if __name__=="__main__":main()
