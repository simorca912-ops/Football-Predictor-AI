#!/usr/bin/env python3
"""Prior-only qualification gate; compare existing selected picks with filtered picks."""
import argparse,gzip,json,math
from collections import defaultdict
from datetime import datetime

def lower(h,n):
 if not n:return 0.0
 z=1.959963984540054;p=h/n;d=1+z*z/n
 return (p+z*z/(2*n)-z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/d

def ll(y,p):
 p=max(1e-12,min(1-1e-12,p));return -(y*math.log(p)+(1-y)*math.log(1-p))

def metrics(rows):
 n=len(rows)
 if not n:return {"n":0,"status":"no_qualified_picks"}
 h=sum(int(x["observed_label"]) for x in rows);acc=h/n
 b=sum((x["calibrated_probability"]-x["observed_label"])**2 for x in rows)/n
 bb=sum((x["exact_side_prior_baseline"]-x["observed_label"])**2 for x in rows)/n
 l=sum(ll(x["observed_label"],x["calibrated_probability"]) for x in rows)/n
 lb=sum(ll(x["observed_label"],x["exact_side_prior_baseline"]) for x in rows)/n
 ece=0
 for i in range(10):
  q=[x for x in rows if i/10<=x["calibrated_probability"]<(i+1)/10 or (i==9 and x["calibrated_probability"]==1)]
  if q:ece+=len(q)/n*abs(sum(x["observed_label"] for x in q)/len(q)-sum(x["calibrated_probability"] for x in q)/len(q))
 return {"n":n,"correct":h,"errors":n-h,"accuracy_pct":100*acc,"wilson_lower95_pct":100*lower(h,n),"mean_probability_pct":100*sum(x["calibrated_probability"] for x in rows)/n,"brier":b,"baseline_brier":bb,"brier_skill_pct":100*(1-b/bb) if bb else None,"logloss":l,"baseline_logloss":lb,"logloss_skill_pct":100*(1-l/lb) if lb else None,"ece10":ece}

def evaluate(path,min_prior=300,min_lower=.65,min_lift=.02):
 days=defaultdict(list)
 with gzip.open(path,"rt",encoding="utf-8") as f:
  for line in f:
   r=json.loads(line)
   if int(r.get("selected",0))!=1:continue
   dt=datetime.fromisoformat(r["kickoff_utc"].replace("Z","+00:00"))
   if dt.tzinfo is None:raise ValueError("kickoff_utc must include timezone")
   days[dt.date().isoformat()].append(r)
 state=defaultdict(lambda:{"n":0,"hits":0,"base":0.0,"brier":0.0,"base_brier":0.0,"ll":0.0,"base_ll":0.0})
 baseline=[];qualified=[];rejected=[]
 for day in sorted(days):
  updates=[]
  for r in sorted(days[day],key=lambda x:(x["competition"],x["event_id"],x["market_key"])):
   baseline.append(r);s=state[r["market_key"]];n=s["n"]
   lift=(s["hits"]-s["base"])/n if n else -1
   bs=1-s["brier"]/s["base_brier"] if n and s["base_brier"]>0 else -1
   ls=1-s["ll"]/s["base_ll"] if n and s["base_ll"]>0 else -1
   reasons=[]
   if n<min_prior:reasons.append("insufficient_prior_market_picks")
   if lower(s["hits"],n)<min_lower:reasons.append("prior_wilson_lower_below_gate")
   if lift<min_lift:reasons.append("prior_lift_below_gate")
   if bs<=0:reasons.append("prior_brier_skill_not_positive")
   if ls<=0:reasons.append("prior_logloss_skill_not_positive")
   audit=dict(r,qualification_layer="rejected" if reasons else "qualified",qualification_reasons=reasons,prior_market_n=n,prior_market_lift=lift if n else None,prior_market_wilson_lower95=lower(s["hits"],n) if n else None,prior_market_brier_skill=bs if n else None,prior_market_logloss_skill=ls if n else None)
   (rejected if reasons else qualified).append(audit)
   updates.append((r["market_key"],int(r["observed_label"]),float(r["calibrated_probability"]),float(r["exact_side_prior_baseline"])))
  for k,y,p,b in updates:
   s=state[k];s["n"]+=1;s["hits"]+=y;s["base"]+=b;s["brier"]+=(p-y)**2;s["base_brier"]+=(b-y)**2;s["ll"]+=ll(y,p);s["base_ll"]+=ll(y,b)
 per={}
 for k in sorted({x["market_key"] for x in baseline}):
  a=[x for x in baseline if x["market_key"]==k];q=[x for x in qualified if x["market_key"]==k]
  per[k]={"baseline":metrics(a),"qualified":metrics(q),"retained_pct":100*len(q)/len(a) if a else 0}
 return {"protocol":"market-qualification-layer-prior-only-v1","status":"development_only_not_untouched_confirmation","rules":{"minimum_prior_selected_market_picks":min_prior,"prior_wilson_lower95_min":min_lower,"prior_lift_over_exact_side_baseline_min":min_lift,"prior_brier_skill_positive":True,"prior_logloss_skill_positive":True,"UTC_date_batch_isolation":True},"baseline":metrics(baseline),"qualified":metrics(qualified),"baseline_selected":len(baseline),"qualified_selected":len(qualified),"rejected":len(rejected),"retained_coverage_pct":100*len(qualified)/len(baseline) if baseline else 0,"per_market":per,"interpretation":"Development walk-forward diagnostic only; no production permission and not untouched confirmation."}

def main():
 p=argparse.ArgumentParser();p.add_argument("--ledger",required=True);p.add_argument("--output",default="p0-ledger/qualification-layer-comparison.json");p.add_argument("--min-prior",type=int,default=300);p.add_argument("--min-lower",type=float,default=.65);p.add_argument("--min-lift",type=float,default=.02);a=p.parse_args()
 r=evaluate(a.ledger,a.min_prior,a.min_lower,a.min_lift)
 with open(a.output,"w",encoding="utf-8") as f:json.dump(r,f,indent=2)
 print(json.dumps(r,indent=2))
if __name__=="__main__":main()
