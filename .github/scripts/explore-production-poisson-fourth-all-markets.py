import json, math, os
from collections import defaultdict
from datetime import datetime, timedelta
import numpy as np
from scipy.stats import binomtest

DATA="artifacts/market-discovery-fourth-confirmation-matches.json"
PRED="artifacts/production-poisson-fourth-confirmation-predictions.json"
OUT_JSON="artifacts/production-poisson-fourth-all-market-exploration.json"
OUT_MD="artifacts/production-poisson-fourth-all-market-exploration.md"

def p1(m):return m["homePeriods"][0]["value"],m["awayPeriods"][0]["value"]
def p2(m):return m["homePeriods"][1]["value"],m["awayPeriods"][1]["value"]
def total(m):return m["homeFT"]+m["awayFT"]
MARKETS=[
 ("ft_over_1_5","Full-time total Over 1.5","ft",lambda m:int(total(m)>=2)),
 ("ft_over_2_5","Full-time total Over 2.5 (legacy control)","ft",lambda m:int(total(m)>=3)),
 ("btts_yes","BTTS Yes (legacy control)","ft",lambda m:int(m["homeFT"]>=1 and m["awayFT"]>=1)),
 ("btts_no","BTTS No (legacy control)","ft",lambda m:int(not (m["homeFT"]>=1 and m["awayFT"]>=1))),
 ("ft_over_3_5","Full-time total Over 3.5","ft",lambda m:int(total(m)>=4)),
 ("home_team_over_0_5","Home team scores 1+","ft",lambda m:int(m["homeFT"]>=1)),
 ("home_team_over_1_5","Home team scores 2+","ft",lambda m:int(m["homeFT"]>=2)),
 ("away_team_over_0_5","Away team scores 1+","ft",lambda m:int(m["awayFT"]>=1)),
 ("away_team_over_1_5","Away team scores 2+","ft",lambda m:int(m["awayFT"]>=2)),
 ("home_clean_sheet","Home clean sheet","ft",lambda m:int(m["awayFT"]==0)),
 ("away_clean_sheet","Away clean sheet","ft",lambda m:int(m["homeFT"]==0)),
 ("home_win_to_nil","Home win to nil","ft",lambda m:int(m["homeFT"]>m["awayFT"] and m["awayFT"]==0)),
 ("away_win_to_nil","Away win to nil","ft",lambda m:int(m["awayFT"]>m["homeFT"] and m["homeFT"]==0)),
 ("ft_home_win","Full-time home win","ft",lambda m:int(m["homeFT"]>m["awayFT"])),
 ("ft_draw","Full-time draw","ft",lambda m:int(m["homeFT"]==m["awayFT"])),
 ("ft_away_win","Full-time away win","ft",lambda m:int(m["awayFT"]>m["homeFT"])),
 ("ht_over_0_5","ESPN period 1 total Over 0.5","period",lambda m:int(sum(p1(m))>=1)),
 ("ht_over_1_5","ESPN period 1 total Over 1.5","period",lambda m:int(sum(p1(m))>=2)),
 ("ht_over_2_5","ESPN period 1 total Over 2.5","period",lambda m:int(sum(p1(m))>=3)),
 ("ht_home_score","Home scores in ESPN period 1","period",lambda m:int(p1(m)[0]>=1)),
 ("ht_away_score","Away scores in ESPN period 1","period",lambda m:int(p1(m)[1]>=1)),
 ("ht_home_win","Home wins ESPN period 1","period",lambda m:int(p1(m)[0]>p1(m)[1])),
 ("ht_draw","Draw in ESPN period 1","period",lambda m:int(p1(m)[0]==p1(m)[1])),
 ("ht_away_win","Away wins ESPN period 1","period",lambda m:int(p1(m)[1]>p1(m)[0])),
 ("sh_over_0_5","ESPN period 2 total Over 0.5","period",lambda m:int(sum(p2(m))>=1)),
 ("sh_over_1_5","ESPN period 2 total Over 1.5","period",lambda m:int(sum(p2(m))>=2)),
 ("sh_home_score","Home scores in ESPN period 2","period",lambda m:int(p2(m)[0]>=1)),
 ("sh_away_score","Away scores in ESPN period 2","period",lambda m:int(p2(m)[1]>=1)),
 ("home_both_halves","Home scores in both ESPN periods","period",lambda m:int(p1(m)[0]>=1 and p2(m)[0]>=1)),
 ("away_both_halves","Away scores in both ESPN periods","period",lambda m:int(p1(m)[1]>=1 and p2(m)[1]>=1)),
]

def ece(y,p,bins=10):
    y=np.asarray(y);p=np.asarray(p);edges=np.linspace(0,1,bins+1);out=0.0
    for i in range(bins):
        mask=(p>=edges[i])&(p<(edges[i+1] if i<bins-1 else edges[i+1]+1e-12))
        if mask.any():out+=mask.sum()/len(y)*abs(float(y[mask].mean())-float(p[mask].mean()))
    return float(out)
def wilson(k,n,z=1.96):
    if not n:return [None,None]
    p=k/n;d=1+z*z/n;c=(p+z*z/(2*n))/d;h=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
    return [round(c-h,4),round(c+h,4)]
def holm(pvals):
    order=sorted(range(len(pvals)),key=lambda i:pvals[i]);out=[None]*len(pvals);running=0.0
    for rank,i in enumerate(order):
        running=max(running,min(1.0,(len(pvals)-rank)*pvals[i]));out[i]=running
    return out
def production_probability(m,prediction,market):
    if market in ("ft_over_2_5","btts_yes","btts_no"):
        lh=float(prediction["lambdaHome"]);la=float(prediction["lambdaAway"])
        if market=="ft_over_2_5":
            p=1-math.exp(-(lh+la))*(1+(lh+la)+(lh+la)**2/2)
        else:
            yes=(1-math.exp(-lh))*(1-math.exp(-la))
            p=yes if market=="btts_yes" else 1-yes
        return round(p*100,1)/100
    return float(prediction["markets"][market])
def metric(rows):
    y=np.asarray([x["label"] for x in rows],dtype=int)
    p=np.clip(np.asarray([x["probability"] for x in rows],dtype=float),1e-6,1-1e-6)
    bp=np.clip(np.asarray([x["prior_rate"] for x in rows],dtype=float),1e-6,1-1e-6)
    pred=p>=.5;basepred=bp>=.5;correct=pred==y;basecorrect=basepred==y
    acc=float(correct.mean());baseacc=float(basecorrect.mean())
    brier=float(np.mean((p-y)**2));bb=float(np.mean((bp-y)**2))
    ll=float(np.mean(-(y*np.log(p)+(1-y)*np.log(1-p))))
    bll=float(np.mean(-(y*np.log(bp)+(1-y)*np.log(1-bp))))
    n01=int(np.sum(correct&~basecorrect));n10=int(np.sum(~correct&basecorrect))
    pv=float(binomtest(n01,n01+n10,.5,alternative="greater").pvalue) if n01+n10 else 1.0
    by={}
    for league in sorted(set(x["league"] for x in rows)):
        ix=np.array([i for i,x in enumerate(rows) if x["league"]==league],dtype=int)
        if len(ix)<10:continue
        la=float(correct[ix].mean());lb=float(basecorrect[ix].mean())
        by[league]={"n":len(ix),"accuracy":round(la,4),"baseline":round(lb,4),"lift_pp":round((la-lb)*100,2)}
    pos=sum(x["lift_pp"]>0 for x in by.values())
    return {"n":len(y),"accuracy":round(acc,4),"accuracy_ci95":wilson(int(correct.sum()),len(y)),
      "rolling_baseline_accuracy":round(baseacc,4),"accuracy_lift_pp":round((acc-baseacc)*100,2),
      "brier":round(brier,5),"baseline_brier":round(bb,5),"brier_skill":round(1-brier/bb,5) if bb>0 else None,
      "logloss":round(ll,5),"baseline_logloss":round(bll,5),"logloss_skill":round(1-ll/bll,5) if bll>0 else None,
      "ece10":round(ece(y,p),5),"mcnemar_p_improvement":pv,
      "positive_competitions":pos,"competitions_evaluated":len(by),
      "positive_competition_rate":round(pos/len(by),4) if by else None,
      "per_competition":by}

def main():
    raw=json.load(open(DATA));pred=json.load(open(PRED))
    pm={x["eventId"]:x for x in pred["predictions"]}
    matches=sorted(raw["matches"],key=lambda x:(x["league"],x["date"],x["eventId"]))
    groups=defaultdict(list)
    for m in matches:groups[(m["league"],m["date"][:10])].append(m)
    leaguehist=defaultdict(list);rows=defaultdict(list)
    for (league,day),group in sorted(groups.items(),key=lambda x:x[0][1]):
        for m in group:
            pp=pm.get(m["eventId"])
            if not pp or pp["homePriorN"]<3 or pp["awayPriorN"]<3:continue
            cutoff=datetime.fromisoformat(m["date"].replace("Z","+00:00"))-timedelta(hours=6)
            prior=[x for x in leaguehist[league] if datetime.fromisoformat(x["date"].replace("Z","+00:00"))<=cutoff]
            if len(prior)<20:continue
            for market,label,family,fn in MARKETS:
                if family=="period":
                    market_prior=[x for x in prior if x["validTwoPeriods"]]
                    if not m["validTwoPeriods"] or len(market_prior)<20:continue
                else:market_prior=prior
                prior_rate=float(np.mean([fn(x) for x in market_prior]))
                rows[market].append({"eventId":m["eventId"],"market":market,"league":league,"label":fn(m),
                  "probability":production_probability(m,pp,market),"prior_rate":prior_rate})
        leaguehist[league].extend(group)
    results=[]
    for market,label,family,fn in MARKETS:
        met=metric(rows[market])
        results.append({"market":market,"label":label,"family":family,"metrics":met})
    adj=holm([x["metrics"]["mcnemar_p_improvement"] for x in results])
    for x,padj in zip(results,adj):
        x["metrics"]["holm_p_across_30_markets"]=round(padj,6)
        m=x["metrics"]
        x["exploratory_candidate"]=(m["n"]>=1000 and m["accuracy_lift_pp"]>0 and
          m["brier_skill"] is not None and m["brier_skill"]>0 and padj<.05 and
          m["positive_competition_rate"] is not None and m["positive_competition_rate"]>=.60 and
          m["competitions_evaluated"]>=15)
    # Predeclared max-confidence market selector, compared with the rolling baseline for the exact market it selects.
    by_event=defaultdict(list)
    for market_rows in rows.values():
        for row in market_rows:
            confidence=max(row["probability"],1-row["probability"])
            by_event[row["eventId"]].append((confidence,row))
    selector=[]
    for event,items in by_event.items():
        confidence,row=max(items,key=lambda x:x[0])
        correct=((row["probability"]>=.5)==bool(row["label"]))
        base_correct=((row["prior_rate"]>=.5)==bool(row["label"]))
        selector.append({"eventId":event,"market":row["market"],"confidence":confidence,
          "correct":bool(correct),"base_correct":bool(base_correct)})
    sy=np.asarray([int(x["correct"]) for x in selector],dtype=int)
    sb=np.asarray([int(x["base_correct"]) for x in selector],dtype=int)
    sn01=int(np.sum((sy==1)&(sb==0)));sn10=int(np.sum((sy==0)&(sb==1)))
    selector_p=float(binomtest(sn01,sn01+sn10,.5,alternative="greater").pvalue) if sn01+sn10 else 1.0
    selector_metrics={"n":len(selector),"accuracy":round(float(sy.mean()),4) if len(sy) else None,
      "same_selected_market_baseline_accuracy":round(float(sb.mean()),4) if len(sb) else None,
      "lift_pp":round(float((sy.mean()-sb.mean())*100),2) if len(sy) else None,
      "mcnemar_p_improvement":selector_p,"model_correct_baseline_wrong":sn01,
      "model_wrong_baseline_correct":sn10,
      "ci95":wilson(int(sy.sum()),len(sy))}
    selector_metrics["confidence"]={}
    for threshold in (.7,.8,.9):
        ix=[i for i,x in enumerate(selector) if x["confidence"]>=threshold]
        selector_metrics["confidence"][str(threshold)]={"n":len(ix),
          "coverage":round(len(ix)/len(selector),4) if selector else None,
          "accuracy":round(float(sy[ix].mean()),4) if ix else None}
    report={"generatedAt":datetime.utcnow().isoformat()+"Z","source":"ESPN public soccer API only",
      "engine":"Existing production Poisson source functions; same fixed engine, no refit",
      "independentCohort":True,"exploratoryOnly":True,"noOddsUsed":True,
      "warning":"Only Home Team Over 1.5 and Full-time Home Win were pre-registered in this cohort. All other market results below are exploratory, subject to 30-market Holm correction, and require a new pre-registered confirmation before promotion.",
      "dataset":{"collection":raw["totals"],"productionPredictions":pred["counts"],
        "competitions":len(set(x["league"] for x in matches)),"dateMin":min(x["date"] for x in matches),
        "dateMax":max(x["date"] for x in matches)},
      "markets":sorted(results,key=lambda x:(x["metrics"]["brier_skill"] or -9),reverse=True),
      "bestMarketPerFixtureSelector":selector_metrics}
    os.makedirs("artifacts",exist_ok=True)
    json.dump(report,open(OUT_JSON,"w"),indent=2)
    lines=["# Production Poisson: 27-Market Independent-Cohort Exploration","",
      "This is exploratory analysis on the fourth independent 25-competition holdout. Only Home Team Over 1.5 and Full-time Home Win were pre-registered; other markets require another untouched confirmation.",
      "",json.dumps(report["dataset"],indent=2),"",
      "| Market | N | Accuracy | Rolling baseline | Lift (pp) | Brier skill | LogLoss skill | ECE | Positive comps | Holm p (27) | Candidate |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for x in report["markets"]:
        m=x["metrics"]
        lines.append("| "+x["label"]+" | "+str(m["n"])+" | "+str(m["accuracy"])+" | "+
          str(m["rolling_baseline_accuracy"])+" | "+str(m["accuracy_lift_pp"])+" | "+
          str(m["brier_skill"])+" | "+str(m["logloss_skill"])+" | "+str(m["ece10"])+" | "+
          str(m["positive_competitions"])+"/"+str(m["competitions_evaluated"])+" | "+
          str(m["holm_p_across_30_markets"])+" | "+str(x["exploratory_candidate"])+" |")
    sm=report["bestMarketPerFixtureSelector"]
    lines += ["","## Predeclared best-market-per-fixture selector","",
      "| N | Accuracy | Same-selected-market baseline | Lift (pp) | McNemar p | 95% CI |",
      "|---:|---:|---:|---:|---:|---:|",
      "| "+str(sm["n"])+" | "+str(sm["accuracy"])+" | "+str(sm["same_selected_market_baseline_accuracy"])+" | "+
      str(sm["lift_pp"])+" | "+str(sm["mcnemar_p_improvement"])+" | "+str(sm["ci95"])+" |",
      "",
      "Confidence thresholds:",
      "",
      "| Threshold | N | Coverage | Accuracy |",
      "|---:|---:|---:|---:|",
      *["| "+t+" | "+str(v["n"])+" | "+str(v["coverage"])+" | "+str(v["accuracy"])+" |" for t,v in sm["confidence"].items()],
      "",
      "## Decision rule","",
      "- All 27 market p-values are adjusted together using Holm correction.",
      "- Exploratory candidates require N>=1,000, positive accuracy lift and Brier skill, Holm p<0.05, and positive lift in >=60% of >=15 competitions.",
      "- No market other than the two pre-registered markets can be promoted from this cohort; any exploratory candidate needs a fresh pre-registered confirmation.",
      "- Period 1/2 labels remain ordered periods, not verified halves.",
      "- The best-market selector must beat the baseline for the exact market it selects; high raw accuracy alone is insufficient."]
    open(OUT_MD,"w").write("\n".join(lines));print("\n".join(lines))
if __name__=="__main__":main()
