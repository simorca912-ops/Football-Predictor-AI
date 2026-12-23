#!/usr/bin/env python3
"""Prior-only Poisson vs negative-binomial market selector experiment. Research only."""
import argparse, json, math, statistics
from collections import Counter, defaultdict

def pois(lam, cap=10):
    p=[math.exp(-lam)]
    for k in range(1,cap+1): p.append(p[-1]*lam/k)
    return p

def negbin(mean, size, cap=10):
    p=[(size/(size+mean))**size]
    for k in range(1,cap+1):
        p.append(p[-1]*(k-1+size)/k*(mean/(size+mean)))
    return p

def dispersion(values):
    mean=statistics.mean(values); var=statistics.pvariance(values)
    return max(1.5,min(100.0,mean*mean/(var-mean))) if var>mean+1e-9 else 100.0

def markets(lh,la,kind,rh,ra):
    hp=pois(lh) if kind=="poisson" else negbin(lh,rh)
    ap=pois(la) if kind=="poisson" else negbin(la,ra)
    j=[[hp[i]*ap[k] for k in range(11)] for i in range(11)]
    out={
      "1X2_HOME":sum(j[i][k] for i in range(11) for k in range(11) if i>k),
      "1X2_DRAW":sum(j[i][k] for i in range(11) for k in range(11) if i==k),
      "1X2_AWAY":sum(j[i][k] for i in range(11) for k in range(11) if i<k)}
    out.update({"DC_1X":out["1X2_HOME"]+out["1X2_DRAW"],
                "DC_X2":out["1X2_AWAY"]+out["1X2_DRAW"],
                "DC_12":out["1X2_HOME"]+out["1X2_AWAY"]})
    b=sum(j[i][k] for i in range(1,11) for k in range(1,11))
    out.update({"BTTS_YES":b,"BTTS_NO":1-b})
    for n in range(5):
        u=sum(j[i][k] for i in range(11) for k in range(11) if i+k<=n)
        out[f"TOTAL_U{n+0.5}"]=u; out[f"TOTAL_O{n+0.5}"]=1-u
    for side,pmf in (("H",hp),("A",ap)):
        for n in range(4):
            u=sum(pmf[:n+1])
            out[f"{side}_U{n+0.5}"]=u; out[f"{side}_O{n+0.5}"]=1-u
    return out,hp,ap

def label(key,h,a):
    direct={"1X2_HOME":h>a,"1X2_DRAW":h==a,"1X2_AWAY":h<a,
      "DC_1X":h>=a,"DC_X2":a>=h,"DC_12":h!=a,
      "BTTS_YES":h>0 and a>0,"BTTS_NO":h==0 or a==0}
    if key in direct: return int(direct[key])
    family,side=key.split("_"); goals=h+a if family=="TOTAL" else h if family=="H" else a
    under=int(goals<=int(float(side[1:])-0.5))
    return under if side[0]=="U" else 1-under

def wilson(k,n):
    z=1.959963984540054; p=k/n; d=1+z*z/n
    c=(p+z*z/(2*n))/d; w=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
    return [100*(c-w),100*(c+w)]

def ll(y,p):
    p=max(1e-12,min(1-1e-12,p))
    return -(y*math.log(p)+(1-y)*math.log(1-p))

def summary(rows):
    n=len(rows); correct=sum(x["y"] for x in rows); acc=correct/n
    base=sum(x["base"] for x in rows)/n
    brier=sum((x["p"]-x["y"])**2 for x in rows)/n
    bb=sum((x["base"]-x["y"])**2 for x in rows)/n
    loss=sum(ll(x["y"],x["p"]) for x in rows)/n
    bl=sum(ll(x["y"],x["base"]) for x in rows)/n
    bands=[]
    for lo,hi in ((.90,.95),(.95,.97),(.97,.99),(.99,1.000001)):
        g=[x for x in rows if lo<=x["p"]<hi]
        if g: bands.append({"band":[100*lo,min(100,100*hi)],"n":len(g),
          "accuracy_pct":100*sum(x["y"] for x in g)/len(g),
          "mean_probability_pct":100*sum(x["p"] for x in g)/len(g)})
    return {"n":n,"correct":correct,"misses":n-correct,"accuracy_pct":100*acc,
      "wilson95_pct":wilson(correct,n),"exact_side_baseline_pct":100*base,
      "lift_pp":100*(acc-base),"mean_probability_pct":100*sum(x["p"] for x in rows)/n,
      "brier":brier,"baseline_brier":bb,"brier_skill_pct":100*(1-brier/bb),
      "logloss":loss,"baseline_logloss":bl,"logloss_skill_pct":100*(1-loss/bl),
      "calibration_bands":bands,"selected_market_counts":dict(Counter(x["market"] for x in rows)),
      "misses_by_market":dict(Counter(x["market"] for x in rows if not x["y"]))}

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("archive_json"); ap.add_argument("--n",type=int,default=1000)
    ap.add_argument("--output",default="per-match-tail-model-comparison.json")
    args=ap.parse_args()
    matches=sorted(json.load(open(args.archive_json,encoding="utf-8"))["matches"],key=lambda x:x["date"])
    team=defaultdict(list); league=defaultdict(list); predictions=[]
    for m in matches:
        date=m["date"][:10]; comp=m["league"]; hid=m["homeTeamId"]; aid=m["awayTeamId"]
        th=[x for x in team[(comp,hid)] if x["date"][:10]<date][-10:]
        ta=[x for x in team[(comp,aid)] if x["date"][:10]<date][-10:]
        hist=[x for x in league[comp] if x["date"][:10]<date]
        if len(th)>=3 and len(ta)>=3 and len(hist)>=20:
            avh=statistics.mean(x["homeFT"] for x in hist)
            ava=statistics.mean(x["awayFT"] for x in hist); mid=(avh+ava)/2
            hf=statistics.mean(x["gf"] for x in th); hc=statistics.mean(x["ga"] for x in th)
            af=statistics.mean(x["gf"] for x in ta); ac=statistics.mean(x["ga"] for x in ta)
            lh=max(.15,min(3.5,avh*(.5*hf/mid+.5)*(.5*ac/mid+.5)))
            la=max(.15,min(3.5,ava*(.5*af/mid+.5)*(.5*hc/mid+.5)))
            rh=dispersion([x["homeFT"] for x in hist]); ra=dispersion([x["awayFT"] for x in hist])
            for model in ("poisson","negative_binomial"):
                pr,hp,apm=markets(lh,la,model,rh,ra)
                key=max(pr,key=pr.get); y=label(key,m["homeFT"],m["awayFT"])
                base=statistics.mean(label(key,x["homeFT"],x["awayFT"]) for x in hist[-1000:])
                predictions.append({"date":m["date"],"competition":comp,"fixture":m["match"],
                  "model":model,"market":key,"p":pr[key],"y":y,"base":base,
                  "lh":lh,"la":la,"p00":hp[0]*apm[0],
                  "home4plus":1-sum(hp[:4]),"away4plus":1-sum(apm[:4])})
        # Same-date fixtures cannot enter each other's histories.
        team[(comp,hid)].append({"date":m["date"],"gf":m["homeFT"],"ga":m["awayFT"]})
        team[(comp,aid)].append({"date":m["date"],"gf":m["awayFT"],"ga":m["homeFT"]})
        league[comp].append(m)
    eligible=sorted(set((x["date"],x["competition"],x["fixture"]) for x in predictions))
    chosen=set(eligible[:args.n]); grouped={}
    for model in ("poisson","negative_binomial"):
        grouped[model]=[x for x in predictions if x["model"]==model and
          (x["date"],x["competition"],x["fixture"]) in chosen]
    p=grouped["poisson"]; nb=grouped["negative_binomial"]
    if len(p)!=args.n or len(nb)!=args.n: raise SystemExit("Insufficient matched eligible fixtures")
    fixed=sum(not a["y"] and b["y"] for a,b in zip(p,nb))
    newly_wrong=sum(a["y"] and not b["y"] for a,b in zip(p,nb))
    discord=fixed+newly_wrong
    mcnemar=None
    if discord:
        tail=sum(math.comb(discord,k) for k in range(min(fixed,newly_wrong)+1))/(2**discord)
        mcnemar=min(1.0,2*tail)
    errors=[]
    for a,b in zip(p,nb):
        if not a["y"] or not b["y"]:
            errors.append({"date":a["date"],"competition":a["competition"],"fixture":a["fixture"],
              "poisson_market":a["market"],"poisson_correct":bool(a["y"]),
              "negative_binomial_market":b["market"],"negative_binomial_correct":bool(b["y"])})
    report={"status":"exploratory_development_only_not_confirmation","fixtures":args.n,
      "date_start":p[0]["date"],"date_end":p[-1]["date"],
      "competitions":len(set(x["competition"] for x in p)),
      "methods":{"poisson":summary(p),"negative_binomial":summary(nb)},
      "paired":{"markets_changed":sum(a["market"]!=b["market"] for a,b in zip(p,nb)),
        "old_poisson_misses_fixed":fixed,"new_nb_misses":newly_wrong,
        "net_correct_change":fixed-newly_wrong,"exact_two_sided_mcnemar_p":mcnemar},
      "poisson_miss_diagnostics":{"mean_lambda_home":statistics.mean(x["lh"] for x in p if not x["y"]),
        "mean_lambda_away":statistics.mean(x["la"] for x in p if not x["y"]),
        "mean_p00":statistics.mean(x["p00"] for x in p if not x["y"]),
        "mean_home_4plus_probability":statistics.mean(x["home4plus"] for x in p if not x["y"]),
        "mean_away_4plus_probability":statistics.mean(x["away4plus"] for x in p if not x["y"])},
      "paired_error_cases":errors,
      "limitations":["Negative-binomial dispersion is estimated from prior competition-level home/away score moments.",
        "No verified lineup, injury, tactical, live-match or odds inputs.",
        "First 1,000 eligible fixtures are development exploration, not untouched confirmation.",
        "Raw-max selection still concentrates on a small number of high-base-rate markets.",
        "No calibration-aware lower bound, date-cluster bootstrap or multiplicity correction."],
      "safety":"Research only; no production Poisson, UI, slips, database or activation path changed."}
    json.dump(report,open(args.output,"w",encoding="utf-8"),indent=2)
    print(json.dumps(report,indent=2))

if __name__=="__main__": main()
