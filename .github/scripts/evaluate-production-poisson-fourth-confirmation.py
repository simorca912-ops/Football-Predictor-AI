import json, math, os
from collections import defaultdict
from datetime import datetime, timedelta
import numpy as np
from scipy.stats import binomtest

DATA="artifacts/market-discovery-fourth-confirmation-matches.json"
PRED="artifacts/production-poisson-fourth-confirmation-predictions.json"
OUT_JSON="artifacts/production-poisson-fourth-confirmation-results.json"
OUT_MD="artifacts/production-poisson-fourth-confirmation-results.md"
MARKETS=[
 ("home_team_over_1_5","Home team Over 1.5 goals",lambda m:int(m["homeFT"]>=2)),
 ("ft_home_win","Full-time home win (legacy control)",lambda m:int(m["homeFT"]>m["awayFT"])),
]

def ece(y,p,bins=10):
    y=np.asarray(y);p=np.asarray(p);edges=np.linspace(0,1,bins+1);out=0.0
    for i in range(bins):
        mask=(p>=edges[i])&(p<(edges[i+1] if i<bins-1 else edges[i+1]+1e-12))
        if mask.any():out+=mask.sum()/len(y)*abs(float(y[mask].mean())-float(p[mask].mean()))
    return float(out)

def wilson(k,n,z=1.96):
    if n==0:return [None,None]
    p=k/n;d=1+z*z/n;c=(p+z*z/(2*n))/d;h=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
    return [round(c-h,4),round(c+h,4)]

def holm(pvals):
    order=sorted(range(len(pvals)),key=lambda i:pvals[i]);out=[None]*len(pvals);running=0.0
    for rank,i in enumerate(order):
        running=max(running,min(1.0,(len(pvals)-rank)*pvals[i]));out[i]=running
    return out

def bootstrap_skill(y,p,basep,seed):
    rng=np.random.default_rng(seed);n=len(y);brier=[];logloss=[]
    yy=np.asarray(y,dtype=int);pp=np.clip(np.asarray(p,dtype=float),1e-6,1-1e-6)
    bb=np.clip(np.asarray(basep,dtype=float),1e-6,1-1e-6)
    for _ in range(500):
        ix=rng.integers(0,n,n)
        bs=float(np.mean((pp[ix]-yy[ix])**2));bbrier=float(np.mean((bb[ix]-yy[ix])**2))
        ls=float(np.mean(-(yy[ix]*np.log(pp[ix])+(1-yy[ix])*np.log(1-pp[ix]))))
        bl=float(np.mean(-(yy[ix]*np.log(bb[ix])+(1-yy[ix])*np.log(1-bb[ix]))))
        brier.append(1-bs/bbrier if bbrier>0 else 0)
        logloss.append(1-ls/bl if bl>0 else 0)
    return {"brier_skill_ci95":[round(float(np.percentile(brier,2.5)),4),round(float(np.percentile(brier,97.5)),4)],
            "logloss_skill_ci95":[round(float(np.percentile(logloss,2.5)),4),round(float(np.percentile(logloss,97.5)),4)]}

def metric(rows,market):
    y=np.asarray([x["label"] for x in rows],dtype=int)
    p=np.clip(np.asarray([x["probability"] for x in rows],dtype=float),1e-6,1-1e-6)
    basep=np.clip(np.asarray([x["prior_rate"] for x in rows],dtype=float),1e-6,1-1e-6)
    pred=(p>=.5).astype(int);basepred=(basep>=.5).astype(int)
    correct=pred==y;basecorrect=basepred==y
    acc=float(correct.mean());baseacc=float(basecorrect.mean())
    brier=float(np.mean((p-y)**2));basebrier=float(np.mean((basep-y)**2))
    ll=float(np.mean(-(y*np.log(p)+(1-y)*np.log(1-p))))
    basell=float(np.mean(-(y*np.log(basep)+(1-y)*np.log(1-basep))))
    n01=int(np.sum(correct&~basecorrect));n10=int(np.sum(~correct&basecorrect))
    pv=float(binomtest(n01,n01+n10,.5,alternative="greater").pvalue) if n01+n10 else 1.0
    confidence=np.maximum(p,1-p);conf={}
    for t in (.7,.8,.9):
        ix=confidence>=t
        conf[str(t)]={"n":int(ix.sum()),"coverage":round(float(ix.mean()),4),
          "accuracy":round(float(correct[ix].mean()),4) if ix.any() else None,
          "ci95":wilson(int(correct[ix].sum()),int(ix.sum()))}
    byleague={}
    for league in sorted(set(x["league"] for x in rows)):
        ix=np.array([i for i,x in enumerate(rows) if x["league"]==league],dtype=int)
        if len(ix)<10:continue
        la=float(np.mean(correct[ix]));lb=float(np.mean(basecorrect[ix]))
        byleague[league]={"n":len(ix),"actual_rate":round(float(y[ix].mean()),4),
          "accuracy":round(la,4),"rolling_majority_accuracy":round(lb,4),
          "accuracy_lift_pp":round((la-lb)*100,2),
          "brier":round(float(np.mean((p[ix]-y[ix])**2)),5)}
    positive=sum(x["accuracy_lift_pp"]>0 for x in byleague.values())
    boot=bootstrap_skill(y,p,basep,20261223+len(y))
    return {"n":len(y),"accuracy":round(acc,4),"accuracy_ci95":wilson(int(correct.sum()),len(y)),
      "rolling_majority_baseline_accuracy":round(baseacc,4),
      "accuracy_lift_pp":round((acc-baseacc)*100,2),
      "brier":round(brier,5),"rolling_rate_baseline_brier":round(basebrier,5),
      "brier_skill":round(1-brier/basebrier,5) if basebrier>0 else None,
      "logloss":round(ll,5),"rolling_rate_baseline_logloss":round(basell,5),
      "logloss_skill":round(1-ll/basell,5) if basell>0 else None,
      "ece10":round(ece(y,p),5),"confidence":conf,
      "mcnemar_p_improvement":pv,"model_correct_baseline_wrong":n01,
      "model_wrong_baseline_correct":n10,
      "positive_lift_competitions":positive,"competitions_evaluated":len(byleague),
      "positive_lift_competition_rate":round(positive/len(byleague),4) if byleague else None,
      "bootstrap":boot,"per_competition":byleague}

def main():
    with open(DATA) as f: raw=json.load(f)
    with open(PRED) as f: pred=json.load(f)
    predmap={x["eventId"]:x for x in pred["predictions"]}
    matches=sorted(raw["matches"],key=lambda x:(x["league"],x["date"],x["eventId"]))
    grouped=defaultdict(list)
    for m in matches:grouped[(m["league"],m["date"][:10])].append(m)
    leaguehist=defaultdict(list);rows=defaultdict(list)
    for (league,day),group in sorted(grouped.items(),key=lambda x:x[0][1]):
        for m in group:
            p=predmap.get(m["eventId"])
            if not p or p["homePriorN"]<3 or p["awayPriorN"]<3:continue
            cutoff=datetime.fromisoformat(m["date"].replace("Z","+00:00"))-timedelta(hours=6)
            prior=[x for x in leaguehist[league] if datetime.fromisoformat(x["date"].replace("Z","+00:00"))<=cutoff]
            if len(prior)<20:continue
            for market,market_label,label_fn in MARKETS:
                prior_labels=[int(x["homeFT"]>=2) if market=="home_team_over_1_5" else int(x["homeFT"]>x["awayFT"]) for x in prior]
                rate=float(np.mean(prior_labels))
                rows[market].append({"eventId":m["eventId"],"league":league,"date":m["date"],
                  "label":label_fn(m),"probability":p["markets"][market],"prior_rate":rate})
        # Update only after all fixtures on the UTC date have been evaluated.
        leaguehist[league].extend(group)
    results=[]
    for market,market_label,_ in MARKETS:
        results.append({"market":market,"label":market_label,"metrics":metric(rows[market],market)})
    adjusted=holm([x["metrics"]["mcnemar_p_improvement"] for x in results])
    for item,padj in zip(results,adjusted):
        m=item["metrics"];m["holm_p_across_preregistered_markets"]=round(padj,6)
        stability=(m["positive_lift_competition_rate"] is not None and
          m["positive_lift_competition_rate"]>=.60 and m["competitions_evaluated"]>=15)
        item["passes_confirmation_gate"]=bool(m["n"]>=1000 and
          m["accuracy"]>m["rolling_majority_baseline_accuracy"] and
          m["brier_skill"] is not None and m["brier_skill"]>0 and padj<.05 and stability)
    report={
      "generatedAt":datetime.utcnow().isoformat()+"Z",
      "source":"ESPN public soccer API only",
      "engine":"Original production Poisson functions imported read-only; no app/production source edits",
      "noOddsUsed":True,
      "independentCohort":True,
      "engineLimitations":"No historical xG, congestion, red-card or player-absence inputs in this dataset. The source Poisson core uses goals-only prior records and neutral adjustment multipliers. The tested markets are full-time only.",
      "design":"Fourth independent competition cohort selected only by completed-fixture availability, excluding the 65 competitions used in the three prior cohorts. Each match is predicted walk-forward using only prior completed matches at least six hours before kickoff. Same-UTC-date matches are batched. The production model is fixed; no fitting or threshold tuning is performed on this confirmation cohort. Rolling majority-rate baseline uses only earlier matches in the same competition.",
      "dataset":{"collection":raw["totals"],"productionPredictions":pred["counts"],
        "dateMin":min(x["date"] for x in matches) if matches else None,
        "dateMax":max(x["date"] for x in matches) if matches else None,
        "competitions":len(set(x["league"] for x in matches))},
      "markets":results,
      "gate":">=1,000 predictions; accuracy and Brier skill above rolling prior-rate baseline; one-sided McNemar Holm p<0.05 across the two preregistered markets; positive accuracy lift in >=60% of >=15 competitions."
    }
    os.makedirs("artifacts",exist_ok=True)
    with open(OUT_JSON,"w") as f:json.dump(report,f,indent=2)
    lines=["# Independent Production Poisson Confirmation","",
      "Generated: "+report["generatedAt"],
      "Source: ESPN public soccer API only. No odds/bookmaker prices.",
      "",
      "## Dataset",json.dumps(report["dataset"],indent=2),"",
      "## Pre-registered market results","",
      "| Market | N | Accuracy | Rolling baseline | Lift (pp) | Brier | Brier skill | LogLoss | LogLoss skill | ECE | Positive leagues | Holm p | Gate pass |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for x in results:
        m=x["metrics"]
        lines.append("| "+x["label"]+" | "+str(m["n"])+" | "+str(m["accuracy"])+" | "+
          str(m["rolling_majority_baseline_accuracy"])+" | "+str(m["accuracy_lift_pp"])+" | "+
          str(m["brier"])+" | "+str(m["brier_skill"])+" | "+str(m["logloss"])+" | "+
          str(m["logloss_skill"])+" | "+str(m["ece10"])+" | "+
          str(m["positive_lift_competitions"])+"/"+str(m["competitions_evaluated"])+" | "+
          str(m["holm_p_across_preregistered_markets"])+" | "+str(x["passes_confirmation_gate"])+" |")
    lines += ["","## Confidence-filtered results","",
      "| Market | Threshold | N | Coverage | Accuracy | 95% CI |",
      "|---|---:|---:|---:|---:|---:|"]
    for x in results:
        for threshold,m in x["metrics"]["confidence"].items():
            lines.append("| "+x["label"]+" | "+threshold+" | "+str(m["n"])+" | "+
              str(m["coverage"])+" | "+str(m["accuracy"])+" | "+str(m["ci95"])+" |")
    lines += ["","## Interpretation","",
      "- This cohort excludes the 25-competition discovery cohort and the 25-competition first independent confirmation cohort.",
      "- Every prediction is generated before its target result using a six-hour prior-match barrier.",
      "- The baseline is a rolling same-competition rate calculated only from earlier matches.",
      "- Period 1/2 markets are deliberately excluded; this confirmation tests full-time markets only.",
      "- A pass is evidence for a candidate, not automatic production activation or a guarantee.",
      "- No market is approved automatically."]
    with open(OUT_MD,"w") as f:f.write("\n".join(lines))
    print("\n".join(lines))

if __name__=="__main__":main()
