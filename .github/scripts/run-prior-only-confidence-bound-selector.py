#!/usr/bin/env python3
"""Prior-only reliability-bin lower-bound selector with abstention. Research only."""
import argparse,json,math,random,statistics
from collections import defaultdict,Counter

def pmf(l):
 p=[math.exp(-l)]
 for k in range(1,11):p.append(p[-1]*l/k)
 return p

def markets(lh,la):
 hp,ap=pmf(lh),pmf(la);j=[[hp[i]*ap[k] for k in range(11)] for i in range(11)]
 o={"1X2_HOME":sum(j[i][k] for i in range(11) for k in range(11) if i>k),
    "1X2_DRAW":sum(j[i][k] for i in range(11) for k in range(11) if i==k),
    "1X2_AWAY":sum(j[i][k] for i in range(11) for k in range(11) if i<k)}
 o.update({"DC_1X":o["1X2_HOME"]+o["1X2_DRAW"],"DC_X2":o["1X2_AWAY"]+o["1X2_DRAW"],
           "DC_12":o["1X2_HOME"]+o["1X2_AWAY"]})
 b=sum(j[i][k] for i in range(1,11) for k in range(1,11));o.update({"BTTS_YES":b,"BTTS_NO":1-b})
 for n in range(5):
  u=sum(j[i][k] for i in range(11) for k in range(11) if i+k<=n)
  o[f"TOTAL_U{n+.5}"]=u;o[f"TOTAL_O{n+.5}"]=1-u
 for side,a in (("H",hp),("A",ap)):
  for n in range(4):
   u=sum(a[:n+1]);o[f"{side}_U{n+.5}"]=u;o[f"{side}_O{n+.5}"]=1-u
 return o

def label(k,h,a):
 d={"1X2_HOME":h>a,"1X2_DRAW":h==a,"1X2_AWAY":h<a,"DC_1X":h>=a,
    "DC_X2":a>=h,"DC_12":h!=a,"BTTS_YES":h>0 and a>0,"BTTS_NO":h==0 or a==0}
 if k in d:return int(d[k])
 f,s=k.split("_");g=h+a if f=="TOTAL" else h if f=="H" else a
 u=int(g<=int(float(s[1:])-.5));return u if s[0]=="U" else 1-u

def wilson(k,n):
 z=1.959963984540054;p=k/n;d=1+z*z/n;c=(p+z*z/(2*n))/d;w=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
 return [c-w,c+w]

def logloss(y,p):
 p=max(1e-12,min(1-1e-12,p));return -(y*math.log(p)+(1-y)*math.log(1-p))

def summarize(picks):
 n=len(picks);k=sum(x["y"] for x in picks);acc=k/n;base=sum(x["base"] for x in picks)/n
 b=sum((x["p"]-x["y"])**2 for x in picks)/n;bb=sum((x["base"]-x["y"])**2 for x in picks)/n
 ll=sum(logloss(x["y"],x["p"]) for x in picks)/n;bl=sum(logloss(x["y"],x["base"]) for x in picks)/n
 return {"n":n,"correct":k,"misses":n-k,"accuracy_pct":100*acc,
  "wilson95_pct":[100*x for x in wilson(k,n)],"exact_side_baseline_pct":100*base,
  "lift_pp":100*(acc-base),"mean_calibrated_probability_pct":100*sum(x["p"] for x in picks)/n,
  "mean_lower95_pct":100*sum(x["lower"] for x in picks)/n,"brier":b,
  "brier_skill_pct":100*(1-b/bb),"logloss":ll,"logloss_skill_pct":100*(1-ll/bl)}

def main():
 ap=argparse.ArgumentParser();ap.add_argument("archive_json");ap.add_argument("--n",type=int,default=1000)
 ap.add_argument("--output",default="confidence-bound-selector.json");ap.add_argument("--bootstrap",type=int,default=3000)
 args=ap.parse_args()
 matches=sorted(json.load(open(args.archive_json,encoding="utf-8"))["matches"],key=lambda x:x["date"])
 bydate=defaultdict(list)
 for m in matches:bydate[m["date"][:10]].append(m)
 teams=defaultdict(list);leagues=defaultdict(list);cal=defaultdict(list);rows=[]
 for date in sorted(bydate):
  batch=bydate[date];candidate_updates=[]
  for m in batch:
   c=m["league"];h=m["homeTeamId"];a=m["awayTeamId"]
   th=[x for x in teams[(c,h)] if x["date"][:10]<date][-10:]
   ta=[x for x in teams[(c,a)] if x["date"][:10]<date][-10:]
   hist=[x for x in leagues[c] if x["date"][:10]<date]
   if len(th)<3 or len(ta)<3 or len(hist)<20:continue
   avh=statistics.mean(x["homeFT"] for x in hist);ava=statistics.mean(x["awayFT"] for x in hist);mid=(avh+ava)/2
   hf=statistics.mean(x["gf"] for x in th);hc=statistics.mean(x["ga"] for x in th)
   af=statistics.mean(x["gf"] for x in ta);ac=statistics.mean(x["ga"] for x in ta)
   lh=max(.15,min(3.5,avh*(.5*hf/mid+.5)*(.5*ac/mid+.5)))
   la=max(.15,min(3.5,ava*(.5*af/mid+.5)*(.5*hc/mid+.5)))
   candidates=[]
   for key,p in markets(lh,la).items():
    y=label(key,m["homeFT"],m["awayFT"])
    base=statistics.mean(label(key,x["homeFT"],x["awayFT"]) for x in hist[-1000:])
    bin_id=min(19,max(0,int(p*20)));prior=cal[(key,bin_id)];nprior=len(prior)
    if nprior>=100:
     hits=sum(prior);pcal=hits/nprior;lower=wilson(hits,nprior)[0];edge=lower-base
     if pcal>=.70 and lower>=.65 and edge>=.02:
      candidates.append({"key":key,"p":pcal,"lower":lower,"base":base,"edge":edge,"y":y,"nprior":nprior})
    candidate_updates.append((key,bin_id,y))
   pick=max(candidates,key=lambda x:(x["lower"],x["edge"],x["key"])) if candidates else None
   rows.append({"date":m["date"],"competition":c,"fixture":m["match"],"pick":pick,
                "qualified_candidates":len(candidates)})
  # Same-day outcomes are added only after every prediction in that UTC-date batch.
  for key,bin_id,y in candidate_updates:cal[(key,bin_id)].append(y)
  for m in batch:
   c=m["league"];h=m["homeTeamId"];a=m["awayTeamId"]
   teams[(c,h)].append({"date":m["date"],"gf":m["homeFT"],"ga":m["awayFT"]})
   teams[(c,a)].append({"date":m["date"],"gf":m["awayFT"],"ga":m["homeFT"]})
   leagues[c].append(m)
  if len(rows)>=args.n:break
 rows=rows[:args.n]
 if len(rows)!=args.n:raise SystemExit("Insufficient eligible fixtures")
 picks=[x["pick"]|{"date":x["date"][:10],"competition":x["competition"]} for x in rows if x["pick"]]
 if not picks:raise SystemExit("No picks qualified")
 bymarket=defaultdict(list);bycomp=defaultdict(list);byday=defaultdict(list)
 for x in picks:bymarket[x["key"]].append(x);bycomp[x["competition"]].append(x);byday[x["date"]].append(x)
 market_stats={k:{"n":len(v),"accuracy_pct":100*sum(x["y"] for x in v)/len(v),
  "baseline_pct":100*sum(x["base"] for x in v)/len(v),
  "lift_pp":100*sum(x["y"]-x["base"] for x in v)/len(v)} for k,v in sorted(bymarket.items())}
 comp_stats={k:{"n":len(v),"accuracy_pct":100*sum(x["y"] for x in v)/len(v),
  "baseline_pct":100*sum(x["base"] for x in v)/len(v),
  "lift_pp":100*sum(x["y"]-x["base"] for x in v)/len(v)} for k,v in sorted(bycomp.items())}
 rng=random.Random(20261223);dates=list(byday);boot_lift=[];boot_acc=[]
 for _ in range(args.bootstrap):
  group=[p for d in (rng.choice(dates) for _ in dates) for p in byday[d]]
  if group:
   boot_lift.append(sum(x["y"]-x["base"] for x in group)/len(group))
   boot_acc.append(sum(x["y"] for x in group)/len(group))
 boot_lift.sort();boot_acc.sort()
 lo=int(.025*len(boot_lift));hi=max(lo,int(.975*len(boot_lift))-1)
 summary_all=summarize(picks)
 report={"status":"exploratory_development_only_not_confirmation","fixtures":len(rows),
  "date_start":rows[0]["date"],"date_end":rows[-1]["date"],
  "selected_picks":len(picks),"abstentions":len(rows)-len(picks),
  "coverage_pct":100*len(picks)/len(rows),"selector_thresholds":{"calibrated_probability_min":.70,
   "wilson_lower95_min":.65,"lower95_minus_exact_market_baseline_min":.02,
   "reliability_bin_width":.05,"minimum_prior_observations_per_market_bin":100},
  "selected_metrics":summary_all,
  "date_cluster_bootstrap":{"dates_with_picks":len(dates),"replicates":args.bootstrap,
   "accuracy_ci95_pct":[100*boot_acc[lo],100*boot_acc[hi]],
   "lift_ci95_pp":[100*boot_lift[lo],100*boot_lift[hi]]},
  "per_market":market_stats,"per_competition":comp_stats,
  "competition_stability":{"competitions_with_picks":len(comp_stats),
   "competitions_with_at_least_10_picks":sum(v["n"]>=10 for v in comp_stats.values()),
   "positive_lift_competitions_all":sum(v["lift_pp"]>0 for v in comp_stats.values()),
   "positive_lift_competitions_min10":sum(v["lift_pp"]>0 for v in comp_stats.values() if v["n"]>=10)},
  "limitations":["Only the first chronological 1,000 eligible fixtures; development cohort, not untouched confirmation.",
   "Wilson bounds use prior market-side probability-bin outcomes; date-cluster bootstrap is exploratory and not multiplicity-adjusted.",
   "Market sides are dependent; no Holm correction or independent market approval.",
   "Competition groups with few selected picks have unstable estimates.",
   "No corners/cards because this archive lacks verified complete event-stat outcomes."],
  "safety":"Research only; no odds inputs and no production Poisson, UI, slips, database or activation path changed."}
 json.dump(report,open(args.output,"w",encoding="utf-8"),indent=2);print(json.dumps(report,indent=2))
if __name__=="__main__":main()
