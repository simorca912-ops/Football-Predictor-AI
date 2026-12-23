#!/usr/bin/env python3
"""Candidate-level qualification selector across the full 34-side ledger.

The original Poisson probabilities and frozen selector eligibility/ranking are
read-only. Added qualification evidence is learned from prior eligible
candidate opportunities for the same exact market side. UTC date batches are
isolated. At most one qualified market is selected per fixture; otherwise abstain.
"""
import argparse
import gzip
import json
import math
from collections import defaultdict
from datetime import datetime


def wilson_lower(hits, n):
    if not n:
        return 0.0
    z = 1.959963984540054
    p = hits / n
    den = 1 + z*z/n
    return (p + z*z/(2*n) - z*math.sqrt(p*(1-p)/n + z*z/(4*n*n))) / den


def logloss(y, p):
    p = max(1e-12, min(1-1e-12, p))
    return -(y*math.log(p) + (1-y)*math.log(1-p))


def metrics(rows):
    n = len(rows)
    if not n:
        return {"n": 0, "status": "no_selected_picks"}
    hits = sum(int(r["observed_label"]) for r in rows)
    brier = sum((r["calibrated_probability"]-r["observed_label"])**2 for r in rows)/n
    base_brier = sum((r["exact_side_prior_baseline"]-r["observed_label"])**2 for r in rows)/n
    ll = sum(logloss(r["observed_label"],r["calibrated_probability"]) for r in rows)/n
    base_ll = sum(logloss(r["observed_label"],r["exact_side_prior_baseline"]) for r in rows)/n
    ece = 0.0
    for b in range(10):
        part = [r for r in rows if b/10 <= r["calibrated_probability"] < (b+1)/10 or (b == 9 and r["calibrated_probability"] == 1)]
        if part:
            ece += len(part)/n*abs(sum(r["observed_label"] for r in part)/len(part)-sum(r["calibrated_probability"] for r in part)/len(part))
    return {
        "n":n,"correct":hits,"errors":n-hits,"accuracy_pct":100*hits/n,
        "wilson_lower95_pct":100*wilson_lower(hits,n),
        "mean_probability_pct":100*sum(r["calibrated_probability"] for r in rows)/n,
        "brier":brier,"baseline_brier":base_brier,
        "brier_skill_pct":100*(1-brier/base_brier) if base_brier else None,
        "logloss":ll,"baseline_logloss":base_ll,
        "logloss_skill_pct":100*(1-ll/base_ll) if base_ll else None,"ece10":ece
    }


def evaluate(path, min_prior=300, min_lower=.65, min_lift=.02):
    by_date = defaultdict(list)
    with gzip.open(path,"rt",encoding="utf-8") as f:
        for line in f:
            r=json.loads(line)
            dt=datetime.fromisoformat(r["kickoff_utc"].replace("Z","+00:00"))
            if dt.tzinfo is None:
                raise ValueError("kickoff_utc must include timezone")
            by_date[dt.date().isoformat()].append(r)

    state=defaultdict(lambda:{"n":0,"hits":0,"base":0.0,"brier":0.0,"base_brier":0.0,"ll":0.0,"base_ll":0.0})
    baseline=[];selected=[];eligible_opportunities=defaultdict(int)
    fixtures_seen=set();market_switches=0;no_pick=0
    for day in sorted(by_date):
        fixtures=defaultdict(lambda:{"eligible":[],"baseline":None})
        updates=[]
        for r in sorted(by_date[day],key=lambda x:(x["competition"],x["event_id"],x["market_key"])):
            event=str(r["event_id"]);fixtures_seen.add(event)
            if int(r.get("selected",0))==1:
                baseline.append(r);fixtures[event]["baseline"]=r
            if r.get("qualification_status")!="qualified":
                continue
            key=r["market_key"];s=state[key];n=s["n"]
            lift=(s["hits"]-s["base"])/n if n else -1.0
            bskill=1-s["brier"]/s["base_brier"] if n and s["base_brier"]>0 else -1.0
            lskill=1-s["ll"]/s["base_ll"] if n and s["base_ll"]>0 else -1.0
            reasons=[]
            if n<min_prior: reasons.append("insufficient_prior_eligible_opportunities")
            if wilson_lower(s["hits"],n)<min_lower: reasons.append("prior_wilson_lower_below_gate")
            if lift<min_lift: reasons.append("prior_lift_below_gate")
            if bskill<=0: reasons.append("prior_brier_skill_not_positive")
            if lskill<=0: reasons.append("prior_logloss_skill_not_positive")
            eligible_opportunities[key]+=1
            if not reasons:
                fixtures[event]["eligible"].append(r)
            updates.append((key,int(r["observed_label"]),float(r["calibrated_probability"]),float(r["exact_side_prior_baseline"])))
        # Pick only after all candidate sides for every fixture on this UTC date
        # have been assessed with the state that existed before this date.
        for event,group in fixtures.items():
            candidates=group["eligible"]
            if not candidates:
                no_pick+=1
                continue
            pick=max(candidates,key=lambda x:(x["wilson_lower95"],x["conservative_edge"],x["market_key"]))
            selected.append(pick)
            original=group["baseline"]
            if original and original["market_key"]!=pick["market_key"]:
                market_switches+=1
        # Candidate outcomes from this UTC date enter the state only after picks
        # for the complete date batch have been made.
        for key,y,p,b in updates:
            s=state[key];s["n"]+=1;s["hits"]+=y;s["base"]+=b
            s["brier"]+=(p-y)**2;s["base_brier"]+=(b-y)**2
            s["ll"]+=logloss(y,p);s["base_ll"]+=logloss(y,b)

    per_market={}
    keys=sorted({r["market_key"] for r in baseline}|{r["market_key"] for r in selected})
    for key in keys:
        b=[r for r in baseline if r["market_key"]==key]
        q=[r for r in selected if r["market_key"]==key]
        per_market[key]={"baseline":metrics(b),"candidate_qualified":metrics(q),
                         "candidate_coverage_pct":100*len(q)/len(b) if b else None,
                         "eligible_candidate_opportunities":eligible_opportunities[key]}
    return {
        "protocol":"all-34-candidate-market-qualification-v1",
        "status":"development_walk_forward_only_not_untouched_confirmation",
        "rules":{"minimum_prior_eligible_candidate_opportunities":min_prior,
                 "prior_wilson_lower95_min":min_lower,"prior_lift_over_exact_side_baseline_min":min_lift,
                 "prior_brier_skill_positive":True,"prior_logloss_skill_positive":True,
                 "base_selector_eligibility_preserved":True,"base_selector_ranking_preserved":True,
                 "UTC_date_batch_isolation":True},
        "eligible_fixtures":len(fixtures_seen),"baseline_selected":len(baseline),
        "candidate_qualified_selected":len(selected),"candidate_layer_abstentions":no_pick,
        "candidate_layer_coverage_pct":100*len(selected)/len(fixtures_seen) if fixtures_seen else 0,
        "market_switches_vs_baseline":market_switches,
        "baseline":metrics(baseline),"candidate_qualified":metrics(selected),
        "per_market":per_market,
        "interpretation":"Development diagnostic only. The original Poisson and base selector are unchanged. No production approval."
    }


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--ledger",required=True)
    p.add_argument("--output",default="p0-ledger/candidate-qualification-comparison.json")
    p.add_argument("--min-prior",type=int,default=300)
    p.add_argument("--min-lower",type=float,default=.65)
    p.add_argument("--min-lift",type=float,default=.02)
    a=p.parse_args()
    result=evaluate(a.ledger,a.min_prior,a.min_lower,a.min_lift)
    with open(a.output,"w",encoding="utf-8") as f:json.dump(result,f,indent=2)
    print(json.dumps(result,indent=2))


if __name__=="__main__":
    main()
