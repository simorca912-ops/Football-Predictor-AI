#!/usr/bin/env python3
"""Prior-only exact-market Platt calibration prototype. Research only."""
import argparse,json,math,statistics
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

def logit(p):
 p=max(1e-6,min(1-1e-6,p));return math.log(p/(1-p))
def sigmoid(z):
 if z>35:return 1-1e-15
 if z< -35:return 1e-15
 return 1/(1+math.exp(-z))

def fit_platt(data):
 # logit(q)=intercept+slope*logit(p); ridge shrinks toward identity (0,1).
 a,b=0.0,1.0
 for _ in range(40):
  g0=g1=h00=h01=h11=0.0
  for p,y in data:
   x=logit(p);q=sigmoid(a+b*x);e=q-y;w=q*(1-q)
   g0+=e;g1+=e*x;h00+=w;h01+=w*x;h11+=w*x*x
  ridge=.5;g0+=ridge*a;g1+=ridge*(b-1);h00+=ridge;h11+=ridge
  det=h00*h11-h01*h01
  if det<1e-12:break
  da=(g0*h11-g1*h01)/det;db=(g1*h00-g0*h01)/det
  a=max(-4,min(4,a-da));b=max(.05,min(5,b-db))
  if abs(da)+abs(db)<1e-7:break
 return a,b

def ll(y,p):
 p=max(1e-12,min(1-1e-12,p));return -(y*math.log(p)+(1-y)*math.log(1-p))

def summarize(rows):
 n=len(rows);k=sum(x["y"] for x in rows);acc=k/n;base=sum(x["base"] for x in rows)/n
 b=sum((x["p"]-x["y"])**2 for x in rows)/n;bb=sum((x["base"]-x["y"])**2 for x in rows)/n
 loss=sum(ll(x["y"],x["p"]) for x in rows)/n;bl=sum(ll(x["y"],x["base"]) for x in rows)/n
 bands=[]
 for lo,hi in ((.90,.95),(.95,.97),(.97,.99),(.99,1.00001)):
  g=[x for x in rows if lo<=x["p"]<hi]
  if g:bands.append({"band_pct":[100*lo,min(100,100*hi)],"n":len(g),
    "accuracy_pct":100*sum(x["y"] for x in g)/len(g),
    "mean_probability_pct":100*sum(x["p"] for x in g)/len(g)})
 return {"n":n,"correct":k,"misses":n-k,"accuracy_pct":100*acc,
  "exact_side_baseline_pct":100*base,"lift_pp":100*(acc-base),
  "mean_probability_pct":100*sum(x["p"] for x in rows)/n,
  "brier":b,"brier_skill_pct":100*(1-b/bb),"logloss":loss,
  "logloss_skill_pct":100*(1-loss/bl),"calibration_bands":bands,
  "selected_markets":dict(Counter(x["key"] for x in rows)),
  "misses_by_market":dict(Counter(x["key"] for x in rows if not x["y"]))}

def main():
 ap=argparse.ArgumentParser();ap.add_argument("archive_json");ap.add_argument("--n",type=int,default=1000)
 ap.add_argument("--output",default="per-market-platt-calibration.json");args=ap.parse_args()
 matches=sorted(json.load(open(args.archive_json,encoding="utf-8"))["matches"],key=lambda x:x["date"])
 bydate=defaultdict(list)
 for m in matches:bydate[m["date"][:10]].append(m)
 teams=defaultdict(list);leagues=defaultdict(list);caldata=defaultdict(list);rows=[]
 for date in sorted(bydate):
  batch=bydate[date];batchrows=[];fitcache={}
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
   ps=markets(lh,la);ys={k:label(k,m["homeFT"],m["awayFT"]) for k in ps}
   bases={k:statistics.mean(label(k,x["homeFT"],x["awayFT"]) for x in hist[-1000:]) for k in ps}
   calibrated={}
   for k,p in ps.items():
    d=caldata[k]
    if len(d)>=100:
     if k not in fitcache:fitcache[k]=fit_platt(d)
     aa,bb=fitcache[k];calibrated[k]=sigmoid(aa+bb*logit(p))
    else:calibrated[k]=p
    batchrows.append((k,p,ys[k]))
   rk=max(ps,key=ps.get);ck=max(calibrated,key=calibrated.get)
   rows.append({"date":m["date"],"competition":c,"fixture":m["match"],
    "score":f"{m['homeFT']}-{m['awayFT']}","raw_key":rk,"raw_p":ps[rk],"raw_y":ys[rk],"raw_base":bases[rk],
    "cal_key":ck,"cal_p":calibrated[ck],"cal_y":ys[ck],"cal_base":bases[ck],
    "cal_history_n":len(caldata[ck])})
  # Same-day labels become available only after all same-day predictions are generated.
  for k,p,y in batchrows:caldata[k].append((p,y))
  for m in batch:
   c=m["league"];h=m["homeTeamId"];a=m["awayTeamId"]
   teams[(c,h)].append({"date":m["date"],"gf":m["homeFT"],"ga":m["awayFT"]})
   teams[(c,a)].append({"date":m["date"],"gf":m["awayFT"],"ga":m["homeFT"]})
   leagues[c].append(m)
  if len(rows)>=args.n:break
 r=rows[:args.n]
 if len(r)!=args.n:raise SystemExit("Insufficient eligible fixtures")
 raw=[{"key":x["raw_key"],"p":x["raw_p"],"y":x["raw_y"],"base":x["raw_base"]} for x in r]
 cal=[{"key":x["cal_key"],"p":x["cal_p"],"y":x["cal_y"],"base":x["cal_base"]} for x in r]
 fixed=sum(not x["raw_y"] and x["cal_y"] for x in r);new=sum(x["raw_y"] and not x["cal_y"] for x in r);disc=fixed+new
 tail=sum(math.comb(disc,k) for k in range(min(fixed,new)+1))/(2**disc) if disc else 0
 report={"status":"exploratory_development_only_not_confirmation","n":len(r),
  "date_start":r[0]["date"],"date_end":r[-1]["date"],"competitions":len(set(x["competition"] for x in r)),
  "raw_max":summarize(raw),"prior_only_platt_max":summarize(cal),
  "paired":{"markets_changed":sum(x["raw_key"]!=x["cal_key"] for x in r),
   "raw_misses_fixed":fixed,"new_calibrated_misses":new,"net_correct_change":fixed-new,
   "exact_two_sided_mcnemar_p":min(1,2*tail) if disc else None},
  "calibrator_history":{"mean_n":statistics.mean(x["cal_history_n"] for x in r),
   "minimum_n":min(x["cal_history_n"] for x in r)},
  "zero_zero_diagnostics":{"raw_over05_misses":sum(x["score"]=="0-0" and x["raw_key"]=="TOTAL_O0.5" for x in r),
   "calibrated_over05_misses":sum(x["score"]=="0-0" and x["cal_key"]=="TOTAL_O0.5" for x in r)},
  "limitations":["Global exact-market Platt calibration is a prototype, not the preregistered confidence-bound selector.",
   "Calibration uses prior candidate predictions only and same-day batches are held out.",
   "The candidate selector still chooses a raw/calibrated maximum and does not abstain.",
   "No untouched later-date confirmation, date-cluster bootstrap or multiplicity correction."],
  "safety":"Research only; no production Poisson, UI, slips, database or activation path changed."}
 json.dump(report,open(args.output,"w",encoding="utf-8"),indent=2);print(json.dumps(report,indent=2))
if __name__=="__main__":main()
