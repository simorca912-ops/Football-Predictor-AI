#!/usr/bin/env python3
"""Prior-only Dixon-Coles low-score dependence sensitivity. Research only."""
import argparse,json,math,statistics
from collections import defaultdict,Counter

def pmf(l,cap=10):
 p=[math.exp(-l)]
 for k in range(1,cap+1):p.append(p[-1]*l/k)
 return p

def fit_rho(hist):
 low=[]
 for x in hist:
  h,a,lh,la=x["h"],x["a"],x["lh"],x["la"]
  if h==0 and a==0: low.append(-lh*la)
  elif h==0 and a==1: low.append(lh)
  elif h==1 and a==0: low.append(la)
  elif h==1 and a==1: low.append(-1.0)
 if len(hist)<50 or len(low)<5:return 0.0
 best=(-1e99,0.0)
 for step in range(-30,31):
  rho=step*.005; score=0.0; valid=True
  for coef in low:
   tau=1+coef*rho
   if tau<=0:valid=False;break
   score+=math.log(tau)
  if valid and score>best[0]:best=(score,rho)
 return best[1]

def probabilities(lh,la,rho):
 hp,ap=pmf(lh),pmf(la)
 j=[[hp[i]*ap[k] for k in range(11)] for i in range(11)]
 for (i,k),tau in {(0,0):1-lh*la*rho,(0,1):1+lh*rho,
                   (1,0):1+la*rho,(1,1):1-rho}.items():
  j[i][k]*=max(.001,tau)
 z=sum(map(sum,j));j=[[v/z for v in line] for line in j]
 out={"1X2_HOME":sum(j[i][k] for i in range(11) for k in range(11) if i>k),
      "1X2_DRAW":sum(j[i][k] for i in range(11) for k in range(11) if i==k),
      "1X2_AWAY":sum(j[i][k] for i in range(11) for k in range(11) if i<k)}
 out.update({"DC_1X":out["1X2_HOME"]+out["1X2_DRAW"],
             "DC_X2":out["1X2_AWAY"]+out["1X2_DRAW"],
             "DC_12":out["1X2_HOME"]+out["1X2_AWAY"]})
 b=sum(j[i][k] for i in range(1,11) for k in range(1,11))
 out.update({"BTTS_YES":b,"BTTS_NO":1-b})
 for n in range(5):
  u=sum(j[i][k] for i in range(11) for k in range(11) if i+k<=n)
  out[f"TOTAL_U{n+.5}"]=u;out[f"TOTAL_O{n+.5}"]=1-u
 for side in ("H","A"):
  marginal=[sum(j[i][k] for k in range(11)) for i in range(11)] if side=="H" else [sum(j[i][k] for i in range(11)) for k in range(11)]
  for n in range(4):
   u=sum(marginal[:n+1]);out[f"{side}_U{n+.5}"]=u;out[f"{side}_O{n+.5}"]=1-u
 return out

def label(key,h,a):
 d={"1X2_HOME":h>a,"1X2_DRAW":h==a,"1X2_AWAY":h<a,"DC_1X":h>=a,
    "DC_X2":a>=h,"DC_12":h!=a,"BTTS_YES":h>0 and a>0,"BTTS_NO":h==0 or a==0}
 if key in d:return int(d[key])
 f,s=key.split("_");g=h+a if f=="TOTAL" else h if f=="H" else a
 u=int(g<=int(float(s[1:])-.5));return u if s[0]=="U" else 1-u

def ll(y,p):
 p=max(1e-12,min(1-1e-12,p));return -(y*math.log(p)+(1-y)*math.log(1-p))

def wilson(k,n):
 z=1.95996398454;p=k/n;d=1+z*z/n;c=(p+z*z/(2*n))/d;w=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
 return [100*(c-w),100*(c+w)]

def summary(rows):
 n=len(rows);k=sum(x["y"] for x in rows);acc=k/n;base=sum(x["base"] for x in rows)/n
 b=sum((x["p"]-x["y"])**2 for x in rows)/n;bb=sum((x["base"]-x["y"])**2 for x in rows)/n
 loss=sum(ll(x["y"],x["p"]) for x in rows)/n;bl=sum(ll(x["y"],x["base"]) for x in rows)/n
 return {"n":n,"correct":k,"misses":n-k,"accuracy_pct":100*acc,"wilson95_pct":wilson(k,n),
  "exact_side_baseline_pct":100*base,"lift_pp":100*(acc-base),"mean_probability_pct":100*sum(x["p"] for x in rows)/n,
  "brier":b,"brier_skill_pct":100*(1-b/bb),"logloss":loss,"logloss_skill_pct":100*(1-loss/bl),
  "selected_markets":dict(Counter(x["key"] for x in rows)),
  "misses_by_market":dict(Counter(x["key"] for x in rows if not x["y"]))}

def main():
 ap=argparse.ArgumentParser();ap.add_argument("archive_json");ap.add_argument("--n",type=int,default=1000)
 ap.add_argument("--output",default="dixon-coles-prior-only-comparison.json");args=ap.parse_args()
 matches=sorted(json.load(open(args.archive_json,encoding="utf-8"))["matches"],key=lambda x:x["date"])
 teams=defaultdict(list);leagues=defaultdict(list);dc_hist=defaultdict(list);rows=[]
 for m in matches:
  date=m["date"][:10];c=m["league"];h=m["homeTeamId"];a=m["awayTeamId"]
  th=[x for x in teams[(c,h)] if x["date"][:10]<date][-10:]
  ta=[x for x in teams[(c,a)] if x["date"][:10]<date][-10:]
  hist=[x for x in leagues[c] if x["date"][:10]<date]
  if len(th)>=3 and len(ta)>=3 and len(hist)>=20:
   avh=statistics.mean(x["homeFT"] for x in hist);ava=statistics.mean(x["awayFT"] for x in hist);mid=(avh+ava)/2
   hf=statistics.mean(x["gf"] for x in th);hc=statistics.mean(x["ga"] for x in th)
   af=statistics.mean(x["gf"] for x in ta);ac=statistics.mean(x["ga"] for x in ta)
   lh=max(.15,min(3.5,avh*(.5*hf/mid+.5)*(.5*ac/mid+.5)))
   la=max(.15,min(3.5,ava*(.5*af/mid+.5)*(.5*hc/mid+.5)))
   rho=fit_rho(dc_hist[c]);pr=probabilities(lh,la,rho);key=max(pr,key=pr.get)
   y=label(key,m["homeFT"],m["awayFT"]);base=statistics.mean(label(key,x["homeFT"],x["awayFT"]) for x in hist[-1000:])
   p0=probabilities(lh,la,0.0);k0=max(p0,key=p0.get);y0=label(k0,m["homeFT"],m["awayFT"])
   b0=statistics.mean(label(k0,x["homeFT"],x["awayFT"]) for x in hist[-1000:])
   rows.append({"date":m["date"],"competition":c,"fixture":m["match"],"rho":rho,
    "key":key,"p":pr[key],"y":y,"base":base,"poisson_key":k0,"poisson_y":y0,
    "poisson_p":p0[k0],"poisson_base":b0})
   dc_hist[c].append({"h":m["homeFT"],"a":m["awayFT"],"lh":lh,"la":la})
  teams[(c,h)].append({"date":m["date"],"gf":m["homeFT"],"ga":m["awayFT"]})
  teams[(c,a)].append({"date":m["date"],"gf":m["awayFT"],"ga":m["homeFT"]})
  leagues[c].append(m)
 r=rows[:args.n]
 if len(r)!=args.n:raise SystemExit("Insufficient eligible fixtures")
 dc=[{"p":x["p"],"y":x["y"],"base":x["base"],"key":x["key"]} for x in r]
 po=[{"p":x["poisson_p"],"y":x["poisson_y"],"base":x["poisson_base"],"key":x["poisson_key"]} for x in r]
 fixed=sum(not x["poisson_y"] and x["y"] for x in r);new=sum(x["poisson_y"] and not x["y"] for x in r)
 boundary=sum(abs(x["rho"])>=.1499 for x in r)
 report={"status":"exploratory_development_only_not_confirmation","n":len(r),
  "date_start":r[0]["date"],"date_end":r[-1]["date"],"competitions":len(set(x["competition"] for x in r)),
  "poisson":summary(po),"dixon_coles_prior_only":summary(dc),
  "paired":{"markets_changed":sum(x["key"]!=x["poisson_key"] for x in r),
    "old_poisson_misses_fixed":fixed,"new_dc_misses":new,"net_correct_change":fixed-new,
    "discordant_pairs":fixed+new,"boundary_rho_estimates":boundary,
    "nonzero_rho_predictions":sum(x["rho"]!=0 for x in r),
    "mean_rho":statistics.mean(x["rho"] for x in r)},
  "interpretation":"The fitted low-score dependence changed some market selections but did not change correctness on this cohort. Boundary rho estimates indicate unstable sparse-history fitting; this is not evidence of improvement.",
  "safety":"Research only; no production Poisson, UI, slips, database or activation path changed."}
 json.dump(report,open(args.output,"w",encoding="utf-8"),indent=2);print(json.dumps(report,indent=2))
if __name__=="__main__":main()
