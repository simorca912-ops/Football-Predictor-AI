#!/usr/bin/env python3
"""Reproduce the raw-max exploratory run from the ESPN historical match JSON.

This is diagnostic only: prior-only score model, no calibration, no approval.
Usage: python .github/scripts/run-per-match-rawmax-exploration.py archive.json --n 1000
"""
import argparse, json, math, statistics
from collections import defaultdict

def poisson(lam, cap=10):
    p=[math.exp(-lam)]
    for k in range(1,cap+1): p.append(p[-1]*lam/k)
    return p

def market_probs(lh, la):
    hp, ap=poisson(lh), poisson(la)
    joint=[[hp[i]*ap[j] for j in range(11)] for i in range(11)]
    out={
      "1X2_HOME":sum(joint[i][j] for i in range(11) for j in range(11) if i>j),
      "1X2_DRAW":sum(joint[i][j] for i in range(11) for j in range(11) if i==j),
      "1X2_AWAY":sum(joint[i][j] for i in range(11) for j in range(11) if i<j)}
    out["DC_1X"]=out["1X2_HOME"]+out["1X2_DRAW"]
    out["DC_X2"]=out["1X2_AWAY"]+out["1X2_DRAW"]
    out["DC_12"]=out["1X2_HOME"]+out["1X2_AWAY"]
    btts=sum(joint[i][j] for i in range(1,11) for j in range(1,11))
    out["BTTS_YES"]=btts; out["BTTS_NO"]=1-btts
    for k in range(5):
        under=sum(joint[i][j] for i in range(11) for j in range(11) if i+j<=k)
        out[f"TOTAL_U{k+0.5}"]=under; out[f"TOTAL_O{k+0.5}"]=1-under
    for side,arr in (("H",hp),("A",ap)):
        cumulative=0.0
        for k in range(4):
            cumulative+=arr[k]
            out[f"{side}_U{k+0.5}"]=cumulative
            out[f"{side}_O{k+0.5}"]=1-cumulative
    return out

def outcome(key,h,a):
    direct={"1X2_HOME":h>a,"1X2_DRAW":h==a,"1X2_AWAY":h<a,
            "DC_1X":h>=a,"DC_X2":a>=h,"DC_12":h!=a,
            "BTTS_YES":h>0 and a>0,"BTTS_NO":not(h>0 and a>0)}
    if key in direct:return int(direct[key])
    bits=key.split("_")
    if bits[0]=="TOTAL":
        typthr=bits[1]; g=h+a
    else:
        typthr=bits[1]; g=h if bits[0]=="H" else a
    typ=typthr[0]; threshold=float(typthr[1:]); cutoff=int(threshold-0.5)
    under=int(g<=cutoff)
    return under if typ=="U" else 1-under

def wilson(k,n):
    if not n:return [None,None]
    z=1.959963984540054; p=k/n; d=1+z*z/n
    c=(p+z*z/(2*n))/d; w=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
    return [c-w,c+w]

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("archive_json"); ap.add_argument("--n",type=int,default=1000)
    ap.add_argument("--output",default="per-match-rawmax-exploration.json")
    args=ap.parse_args()
    matches=json.load(open(args.archive_json,encoding="utf-8"))["matches"]
    matches=sorted(matches,key=lambda x:x["date"])
    team=defaultdict(list); league=defaultdict(list); predictions=[]
    for m in matches:
        date=m["date"][:10]; comp=m["league"]; home=m["homeTeamId"]; away=m["awayTeamId"]
        th=[x for x in team[(comp,home)] if x["date"][:10]<date][-10:]
        ta=[x for x in team[(comp,away)] if x["date"][:10]<date][-10:]
        lh=[x for x in league[comp] if x["date"][:10]<date]
        if len(th)>=3 and len(ta)>=3 and len(lh)>=20:
            avg_h=statistics.mean(x["homeFT"] for x in lh)
            avg_a=statistics.mean(x["awayFT"] for x in lh); mid=(avg_h+avg_a)/2
            hf=statistics.mean(x["gf"] for x in th); hc=statistics.mean(x["ga"] for x in th)
            af=statistics.mean(x["gf"] for x in ta); ac=statistics.mean(x["ga"] for x in ta)
            lam_h=max(.15,min(3.5,avg_h*(.5*hf/mid+.5)*(.5*ac/mid+.5)))
            lam_a=max(.15,min(3.5,avg_a*(.5*af/mid+.5)*(.5*hc/mid+.5)))
            probs=market_probs(lam_h,lam_a)
            key=max(probs,key=probs.get); y=outcome(key,m["homeFT"],m["awayFT"])
            prior=statistics.mean(outcome(key,x["homeFT"],x["awayFT"]) for x in lh[-1000:])
            predictions.append({"date":m["date"],"competition":comp,"market":key,
                "probability":probs[key],"label":y,"baseline":prior})
        team[(comp,home)].append({"date":m["date"],"gf":m["homeFT"],"ga":m["awayFT"]})
        team[(comp,away)].append({"date":m["date"],"gf":m["awayFT"],"ga":m["homeFT"]})
        league[comp].append(m)
    rows=predictions[-args.n:]
    if len(rows)<args.n: raise SystemExit(f"Only {len(rows)} eligible rows; requested {args.n}")
    n=len(rows); hits=sum(x["label"] for x in rows); acc=hits/n
    brier=statistics.mean((x["probability"]-x["label"])**2 for x in rows)
    base_brier=statistics.mean((x["baseline"]-x["label"])**2 for x in rows)
    def ll(y,p):
        p=max(1e-12,min(1-1e-12,p)); return -(y*math.log(p)+(1-y)*math.log(1-p))
    logloss=statistics.mean(ll(x["label"],x["probability"]) for x in rows)
    base_ll=statistics.mean(ll(x["label"],x["baseline"]) for x in rows)
    counts=defaultdict(list)
    for x in rows: counts[x["market"]].append(x)
    report={"status":"exploratory_only_not_confirmation","n":n,"eligible_total":len(predictions),
      "date_start":rows[0]["date"],"date_end":rows[-1]["date"],
      "competitions":len(set(x["competition"] for x in rows)),
      "accuracy":acc,"accuracy_wilson95":wilson(hits,n),
      "baseline_expected_accuracy":statistics.mean(x["baseline"] for x in rows),
      "accuracy_lift_pp":(acc-statistics.mean(x["baseline"] for x in rows))*100,
      "mean_predicted_probability":statistics.mean(x["probability"] for x in rows),
      "brier":brier,"baseline_brier":base_brier,"brier_skill":1-brier/base_brier,
      "logloss":logloss,"baseline_logloss":base_ll,"logloss_skill":1-logloss/base_ll,
      "market_breakdown":{k:{"n":len(v),"accuracy":statistics.mean(x["label"] for x in v),
       "baseline":statistics.mean(x["baseline"] for x in v),
       "lift_pp":(statistics.mean(x["label"] for x in v)-statistics.mean(x["baseline"] for x in v))*100,
       "mean_probability":statistics.mean(x["probability"] for x in v)} for k,v in counts.items()},
      "caveat":"Raw maximum only; no calibration, lower confidence bound, cluster bootstrap or multiplicity correction."}
    json.dump(report,open(args.output,"w",encoding="utf-8"),indent=2)
    print(json.dumps(report,indent=2))

if __name__=="__main__":main()
