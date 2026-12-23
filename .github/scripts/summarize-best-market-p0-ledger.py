#!/usr/bin/env python3
"""Summarize a retained P0 prior-only candidate ledger; descriptive, not approval."""
import argparse,csv,gzip,json,math,random
from collections import defaultdict

def wilson(k,n):
 z=1.959963984540054;p=k/n;d=1+z*z/n;c=(p+z*z/(2*n))/d;w=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
 return [c-w,c+w]
def ll(y,p):
 p=max(1e-12,min(1-1e-12,p));return -(y*math.log(p)+(1-y)*math.log(1-p))
def metrics(rows):
 n=len(rows)
 if not n:return {"n":0}
 hits=sum(x["observed_label"] for x in rows);acc=hits/n
 base=sum(x["exact_side_prior_baseline"] for x in rows)/n
 brier=sum((x["calibrated_probability"]-x["observed_label"])**2 for x in rows)/n
 bb=sum((x["exact_side_prior_baseline"]-x["observed_label"])**2 for x in rows)/n
 logloss=sum(ll(x["observed_label"],x["calibrated_probability"]) for x in rows)/n
 bll=sum(ll(x["observed_label"],x["exact_side_prior_baseline"]) for x in rows)/n
 ece=0.0
 for b in range(10):
  part=[x for x in rows if b/10<=x["calibrated_probability"]<(b+1)/10 or (b==9 and x["calibrated_probability"]==1)]
  if part:ece+=len(part)/n*abs(sum(x["observed_label"] for x in part)/len(part)-sum(x["calibrated_probability"] for x in part)/len(part))
 return {"n":n,"correct":hits,"accuracy_pct":100*acc,"wilson95_pct":[100*x for x in wilson(hits,n)],
  "exact_side_baseline_pct":100*base,"lift_pp":100*(acc-base),
  "mean_calibrated_probability_pct":100*sum(x["calibrated_probability"] for x in rows)/n,
  "mean_wilson_lower95_pct":100*sum(x["wilson_lower95"] for x in rows)/n,
  "brier":brier,"baseline_brier":bb,"brier_skill_pct":100*(1-brier/bb) if bb else None,
  "logloss":logloss,"baseline_logloss":bll,"logloss_skill_pct":100*(1-logloss/bll) if bll else None,"ece10":ece}
def main():
 ap=argparse.ArgumentParser();ap.add_argument("--ledger",required=True);ap.add_argument("--manifest",required=True);ap.add_argument("--output",default="p0-ledger/summary.json");ap.add_argument("--error-csv",default="p0-ledger/selected-picks-error-intelligence.csv");ap.add_argument("--bootstrap",type=int,default=3000);args=ap.parse_args()
 with open(args.manifest,newline="",encoding="utf-8") as f:manifest=list(csv.DictReader(f))
 eligible=sum(x["eligible"]=="1" for x in manifest)
 selected_manifest={x["event_id"]:x["selected_market"] for x in manifest if x["selected_market"]}
 picks=[];by_market=defaultdict(list);by_comp=defaultdict(list);by_date=defaultdict(list)
 with gzip.open(args.ledger,"rt",encoding="utf-8") as f:
  for line in f:
   r=json.loads(line)
   if r["selected"]:
    picks.append(r);by_market[r["market_key"]].append(r);by_comp[r["competition"]].append(r);by_date[r["utc_date"]].append(r)
 if len(selected_manifest)!=len(picks):raise SystemExit("Manifest/ledger selected-count mismatch")
 for x in picks:
  if selected_manifest.get(x["event_id"])!=x["market_key"]:raise SystemExit("Manifest/ledger selected-market mismatch")
 fields=["fixture_id","kickoff_utc","competition","market_key","family","side","probability","baseline_hit","label","home_away_role","history_band","data_coverage_band","selected"]
 with open(args.error_csv,"w",newline="",encoding="utf-8") as out:
  w=csv.DictWriter(out,fieldnames=fields);w.writeheader()
  for x in picks:
   key=x["market_key"];parts=key.split("_")
   if key.startswith(("H_","A_")):side=parts[1][0].lower();role="home" if key.startswith("H_") else "away"
   elif key.startswith("TOTAL_"):side=parts[1][0].lower();role="match"
   elif key.startswith("BTTS_"):side=parts[1].lower();role="match"
   elif key.startswith("DC_"):side=parts[1];role="match"
   elif key.startswith("1X2_"):side=parts[1].lower();role="match"
   else:side=key;role="unknown"
   w.writerow({"fixture_id":x["event_id"],"kickoff_utc":x["kickoff_utc"],"competition":x["competition"],"market_key":key,"family":parts[0],"side":side,"probability":x["calibrated_probability"],"baseline_hit":x["exact_side_prior_baseline"],"label":x["observed_label"],"home_away_role":role,"history_band":"unknown","data_coverage_band":"unknown","selected":1})
 per_market={k:metrics(v) for k,v in sorted(by_market.items())}
 per_comp={k:metrics(v) for k,v in sorted(by_comp.items())}
 dates=sorted(by_date);rng=random.Random(20261223);boot_acc=[];boot_lift=[]
 date_stats=[(len(by_date[d]),sum(x["observed_label"] for x in by_date[d]),sum(x["observed_label"]-x["exact_side_prior_baseline"] for x in by_date[d])) for d in dates]
 for _ in range(args.bootstrap):
  nn=hh=ee=0.0
  for _ in dates:
   a,b,c=date_stats[rng.randrange(len(date_stats))];nn+=a;hh+=b;ee+=c
  boot_acc.append(hh/nn);boot_lift.append(ee/nn)
 boot_acc.sort();boot_lift.sort()
 q=lambda x:[100*x[int(.025*len(x))],100*x[min(len(x)-1,int(.975*len(x))-1)]]
 summary={"protocol":"best-market-p0-ledger-summary-v1","eligible_fixtures":eligible,"selected":len(picks),"abstentions":eligible-len(picks),"coverage_pct":100*len(picks)/eligible,
  "selected_metrics":metrics(picks),"date_cluster_bootstrap":{"dates_with_picks":len(dates),"replicates":args.bootstrap,"seed":20261223,"accuracy_ci95_pct":q(boot_acc),"lift_ci95_pp":q(boot_lift)},
  "per_market":per_market,"per_competition":per_comp,
  "market_confirmation_gate":{"minimum_untouched_oos_picks_per_market":1000,"markets_with_1000_development_picks":sum(v["n"]>=1000 for v in per_market.values()),"selected_market_count":len(per_market),"untouched_confirmation_run":False,"markets_approved":0},
  "negative_descriptive_lift_markets":[k for k,v in per_market.items() if v["lift_pp"]<0],
  "limitations":["Development walk-forward only; not an untouched confirmation holdout.","No date-clustered paired market-family inference or Holm correction in this summary.","Per-market development counts do not satisfy the untouched 1,000-pick gate.","Do not interpret aggregate coverage or accuracy as approval or production permission."]}
 with open(args.output,"w",encoding="utf-8") as f:json.dump(summary,f,indent=2)
 print(json.dumps(summary,indent=2))
if __name__=="__main__":main()
