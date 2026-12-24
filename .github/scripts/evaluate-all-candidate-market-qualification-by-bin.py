#!/usr/bin/env python3
"""Streaming candidate qualification with evidence specific to market x Poisson bin."""
import argparse,gzip,json,math
from collections import defaultdict
from datetime import datetime

def lower(h,n):
 if not n:return 0.0
 z=1.959963984540054;p=h/n;d=1+z*z/n
 return (p+z*z/(2*n)-z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/d

def loss(y,p):
 p=max(1e-12,min(1-1e-12,p));return -(y*math.log(p)+(1-y)*math.log(1-p))

def metrics(rows):
 n=len(rows)
 if not n:return {"n":0,"status":"no_selected_picks"}
 h=sum(int(r["observed_label"]) for r in rows)
 br=sum((r["calibrated_probability"]-r["observed_label"])**2 for r in rows)/n
 bbr=sum((r["exact_side_prior_baseline"]-r["observed_label"])**2 for r in rows)/n
 ll=sum(loss(r["observed_label"],r["calibrated_probability"]) for r in rows)/n
 bll=sum(loss(r["observed_label"],r["exact_side_prior_baseline"]) for r in rows)/n
 ece=0.0
 for i in range(10):
  q=[r for r in rows if i/10<=r["calibrated_probability"]<(i+1)/10 or (i==9 and r["calibrated_probability"]==1)]
  if q:ece+=len(q)/n*abs(sum(r["observed_label"] for r in q)/len(q)-sum(r["calibrated_probability"] for r in q)/len(q))
 return {"n":n,"correct":h,"errors":n-h,"accuracy_pct":100*h/n,"wilson_lower95_pct":100*lower(h,n),"brier":br,"baseline_brier":bbr,"brier_skill_pct":100*(1-br/bbr) if bbr else None,"logloss":ll,"baseline_logloss":bll,"logloss_skill_pct":100*(1-ll/bll) if bll else None,"ece10":ece}

def evaluate(path,min_prior=100,min_lower=.65,min_lift=.02):
 state=defaultdict(lambda:{"n":0,"h":0,"base":0.0,"br":0.0,"bbr":0.0,"ll":0.0,"bll":0.0})
 baseline=[];chosen=[];opps=defaultdict(int);fixtures_n=0;switches=0;abstentions=0;prev=None;batch=[]
 def flush(rows):
  nonlocal fixtures_n,switches,abstentions
  if not rows:return
  fixtures=defaultdict(lambda:{"candidates":[],"baseline":None});updates=[]
  for r in sorted(rows,key=lambda x:(x["competition"],x["event_id"],x["market_key"])):
   ev=str(r["event_id"]);group=fixtures[ev]
   if int(r.get("selected",0))==1:baseline.append(r);group["baseline"]=r
   if r.get("qualification_status")!="qualified":continue
   key=(r["market_key"],int(r["reliability_bin"]));s=state[key];n=s["n"]
   lift=(s["h"]-s["base"])/n if n else -1
   bs=1-s["br"]/s["bbr"] if n and s["bbr"]>0 else -1
   ls=1-s["ll"]/s["bll"] if n and s["bll"]>0 else -1
   ok=(n>=min_prior and lower(s["h"],n)>=min_lower and lift>=min_lift and bs>0 and ls>0)
   opps[key]+=1
   if ok:group["candidates"].append(r)
   updates.append((key,int(r["observed_label"]),float(r["calibrated_probability"]),float(r["exact_side_prior_baseline"])))
  fixtures_n+=len(fixtures)
  for ev,g in fixtures.items():
   if not g["candidates"]:abstentions+=1;continue
   pick=max(g["candidates"],key=lambda x:(x["wilson_lower95"],x["conservative_edge"],x["market_key"]))
   chosen.append(pick)
   if g["baseline"] and g["baseline"]["market_key"]!=pick["market_key"]:switches+=1
  for key,y,p,b in updates:
   s=state[key];s["n"]+=1;s["h"]+=y;s["base"]+=b;s["br"]+=(p-y)**2;s["bbr"]+=(b-y)**2;s["ll"]+=loss(y,p);s["bll"]+=loss(y,b)
 with gzip.open(path,"rt",encoding="utf-8") as f:
  for line in f:
   r=json.loads(line);dt=datetime.fromisoformat(r["kickoff_utc"].replace("Z","+00:00"))
   if dt.tzinfo is None:raise ValueError("kickoff_utc must include timezone")
   day=dt.date().isoformat()
   if prev is not None and day<prev:raise ValueError("ledger must be chronological by UTC date")
   if prev is not None and day!=prev:flush(batch);batch=[]
   prev=day;batch.append(r)
 flush(batch)
 per={}
 keys=sorted({r["market_key"] for r in baseline}|{r["market_key"] for r in chosen})
 for k in keys:
  b=[r for r in baseline if r["market_key"]==k];q=[r for r in chosen if r["market_key"]==k]
  per[k]={"baseline":metrics(b),"candidate_qualified":metrics(q),"retained_vs_baseline_pct":100*len(q)/len(b) if b else None,"qualified_candidate_opportunities":sum(v for (mk,_),v in opps.items() if mk==k)}
 return {"protocol":"all-candidate-market-bin-qualification-v1","status":"development_only_not_untouched_confirmation","rules":{"scope":"exact_market_side_x_original_5pp_reliability_bin","minimum_prior_opportunities_per_market_bin":min_prior,"prior_wilson_lower95_min":min_lower,"prior_lift_over_exact_side_baseline_min":min_lift,"prior_brier_skill_positive":True,"prior_logloss_skill_positive":True,"base_selector_eligibility_and_ranking_preserved":True,"UTC_date_batch_isolation":True},"eligible_fixtures":fixtures_n,"baseline_selected":len(baseline),"candidate_qualified_selected":len(chosen),"abstentions":abstentions,"coverage_pct":100*len(chosen)/fixtures_n if fixtures_n else 0,"market_switches_vs_baseline":switches,"baseline":metrics(baseline),"candidate_qualified":metrics(chosen),"per_market":per}

def main():
 p=argparse.ArgumentParser();p.add_argument("--ledger",required=True);p.add_argument("--output",default="p0-ledger/candidate-qualification-by-bin.json");p.add_argument("--min-prior",type=int,default=100);p.add_argument("--min-lower",type=float,default=.65);p.add_argument("--min-lift",type=float,default=.02);a=p.parse_args()
 x=evaluate(a.ledger,a.min_prior,a.min_lower,a.min_lift)
 with open(a.output,"w",encoding="utf-8") as f:json.dump(x,f,indent=2)
 print(json.dumps(x,indent=2))
if __name__=="__main__":main()
