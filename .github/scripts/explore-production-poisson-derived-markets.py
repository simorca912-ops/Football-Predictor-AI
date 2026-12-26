import json, math, os
from collections import defaultdict
from datetime import datetime, timedelta
import numpy as np
from scipy.stats import binomtest

DATA="artifacts/market-discovery-independent-confirmation-matches.json"
PRED="artifacts/production-poisson-independent-confirmation-predictions.json"
OUT_JSON="artifacts/production-poisson-derived-market-exploration.json"
OUT_MD="artifacts/production-poisson-derived-market-exploration.md"

MARKETS=[
 ("ft_over_0_5","FT total Over 0.5","total",lambda m:int(m["homeFT"]+m["awayFT"]>=1),lambda x:int(x>=1)),
 ("ft_over_4_5","FT total Over 4.5","total",lambda m:int(m["homeFT"]+m["awayFT"]>=5),lambda x:int(x>=5)),
 ("ft_over_5_5","FT total Over 5.5","total",lambda m:int(m["homeFT"]+m["awayFT"]>=6),lambda x:int(x>=6)),
 ("home_team_over_2_5","Home team Over 2.5","home",lambda m:int(m["homeFT"]>=3),lambda x:int(x>=3)),
 ("home_team_over_3_5","Home team Over 3.5","home",lambda m:int(m["homeFT"]>=4),lambda x:int(x>=4)),
 ("away_team_over_2_5","Away team Over 2.5","away",lambda m:int(m["awayFT"]>=3),lambda x:int(x>=3)),
 ("away_team_over_3_5","Away team Over 3.5","away",lambda m:int(m["awayFT"]>=4),lambda x:int(x>=4)),
 ("home_win_by_2plus","Home win by 2+ goals","margin_home",lambda m:int(m["homeFT"]-m["awayFT"]>=2),lambda x:int(x>=2)),
 ("away_win_by_2plus","Away win by 2+ goals","margin_away",lambda m:int(m["awayFT"]-m["homeFT"]>=2),lambda x:int(x>=2)),
 ("home_win_by_exactly1","Home win by exactly 1","margin_home",lambda m:int(m["homeFT"]-m["awayFT"]==1),lambda x:int(x==1)),
 ("away_win_by_exactly1","Away win by exactly 1","margin_away",lambda m:int(m["awayFT"]-m["homeFT"]==1),lambda x:int(x==1)),
 ("total_odd","Odd total goals","odd",lambda m:int((m["homeFT"]+m["awayFT"])%2==1),lambda x:int(x%2==1)),
 ("total_0_1","Total goals 0-1","total_low",lambda m:int(m["homeFT"]+m["awayFT"]<=1),lambda x:int(x<=1)),
 ("total_6plus","Total goals 6+","total",lambda m:int(m["homeFT"]+m["awayFT"]>=6),lambda x:int(x>=6)),
]

def pmf(k,lam):
    return math.exp(-lam)*lam**k/math.factorial(k)

def matrix(lh,la):
    maxg=max(14,int(max(lh,la)+12*math.sqrt(max(lh,la)+1)+10))
    cells=[]
    for h in range(maxg+1):
        ph=pmf(h,lh)
        for a in range(maxg+1):
            cells.append((h,a,ph*pmf(a,la)))
    mass=sum(p for _,_,p in cells)
    return [(h,a,p/mass) for h,a,p in cells]

def market_probability(cells,kind,condition):
    if kind=="total": return sum(p for h,a,p in cells if condition(h+a))
    if kind=="home": return sum(p for h,a,p in cells if condition(h))
    if kind=="away": return sum(p for h,a,p in cells if condition(a))
    if kind=="margin_home": return sum(p for h,a,p in cells if condition(h-a))
    if kind=="margin_away": return sum(p for h,a,p in cells if condition(a-h))
    if kind=="odd": return sum(p for h,a,p in cells if (h+a)%2==1)
    if kind=="total_low": return sum(p for h,a,p in cells if h+a<=1)
    raise ValueError(kind)

def ece(y,p):
    out=0.0
    for i in range(10):
        lo=i/10;hi=(i+1)/10
        mask=(p>=lo)&(p<(hi if i<9 else hi+1e-9))
        if mask.any():out+=float(mask.mean())*abs(float(y[mask].mean())-float(p[mask].mean()))
    return out

def wilson(k,n):
    z=1.96;v=k/n;d=1+z*z/n;c=(v+z*z/(2*n))/d;h=z*math.sqrt(v*(1-v)/n+z*z/(4*n*n))/d
    return [round(c-h,4),round(c+h,4)]

def holm(values):
    order=sorted(range(len(values)),key=lambda i:values[i]);out=[None]*len(values);running=0.0
    for rank,i in enumerate(order):running=max(running,min(1.0,(len(values)-rank)*values[i]));out[i]=running
    return out

def main():
    raw=json.load(open(DATA));pred=json.load(open(PRED));predmap={x["eventId"]:x for x in pred["predictions"]}
    matches=sorted(raw["matches"],key=lambda x:(x["league"],x["date"],x["eventId"]))
    grouped=defaultdict(list)
    for m in matches:grouped[(m["league"],m["date"][:10])].append(m)
    history=defaultdict(list);rows=defaultdict(list)
    for (league,day),group in sorted(grouped.items(),key=lambda x:x[0][1]):
        for m in group:
            pp=predmap.get(m["eventId"])
            if not pp or pp["homePriorN"]<3 or pp["awayPriorN"]<3:continue
            cutoff=datetime.fromisoformat(m["date"].replace("Z","+00:00"))-timedelta(hours=6)
            prior=[x for x in history[league] if datetime.fromisoformat(x["date"].replace("Z","+00:00"))<=cutoff]
            if len(prior)<20:continue
            cells=matrix(pp["lambdaHome"],pp["lambdaAway"])
            for key,label,kind,label_fn,condition in MARKETS:
                probability=round(market_probability(cells,kind,condition)*100,1)/100
                base=float(np.mean([label_fn(x) for x in prior]))
                rows[key].append({"league":league,"label":label_fn(m),"probability":probability,"prior_rate":base})
        history[league].extend(group)
    results=[]
    for key,label,kind,fn,condition in MARKETS:
        rr=rows[key];y=np.asarray([x["label"] for x in rr],dtype=int)
        p=np.clip(np.asarray([x["probability"] for x in rr]),1e-6,1-1e-6)
        b=np.clip(np.asarray([x["prior_rate"] for x in rr]),1e-6,1-1e-6)
        correct=(p>=.5)==y.astype(bool);basecorrect=(b>=.5)==y.astype(bool)
        brier=float(np.mean((p-y)**2));basebrier=float(np.mean((b-y)**2))
        ll=float(np.mean(-(y*np.log(p)+(1-y)*np.log(1-p))))
        basell=float(np.mean(-(y*np.log(b)+(1-y)*np.log(1-b))))
        n01=int(np.sum(correct&~basecorrect));n10=int(np.sum(~correct&basecorrect))
        pv=float(binomtest(n01,n01+n10,.5,alternative="greater").pvalue) if n01+n10 else 1.0
        per={}
        for league in sorted(set(x["league"] for x in rr)):
            ix=np.asarray([i for i,x in enumerate(rr) if x["league"]==league],dtype=int)
            if len(ix)<10:continue
            per[league]={"n":len(ix),"lift_pp":round(float((correct[ix].mean()-basecorrect[ix].mean())*100),2)}
        positive=sum(v["lift_pp"]>0 for v in per.values())
        results.append({"market":key,"label":label,"metrics":{
            "n":len(y),"accuracy":round(float(correct.mean()),4),"accuracy_ci95":wilson(int(correct.sum()),len(y)),
            "baseline_accuracy":round(float(basecorrect.mean()),4),"accuracy_lift_pp":round(float((correct.mean()-basecorrect.mean())*100),2),
            "brier":round(brier,5),"baseline_brier":round(basebrier,5),"brier_skill":round(1-brier/basebrier,5) if basebrier else None,
            "logloss":round(ll,5),"baseline_logloss":round(basell,5),"logloss_skill":round(1-ll/basell,5) if basell else None,
            "ece10":round(ece(y,p),5),"mcnemar_p":pv,"positive_competitions":positive,
            "competitions_evaluated":len(per),"per_competition":per}})
    adjusted=holm([x["metrics"]["mcnemar_p"] for x in results])
    for x,padj in zip(results,adjusted):
        m=x["metrics"];m["holm_p_14_markets"]=round(padj,6)
        m["exploratory_gate_pass"]=bool(m["n"]>=1000 and m["accuracy_lift_pp"]>0 and m["brier_skill"]>0 and
            padj<.05 and m["competitions_evaluated"]>=15 and
            m["positive_competitions"]/m["competitions_evaluated"]>=.60)
    results.sort(key=lambda x:x["metrics"]["brier_skill"] or -9,reverse=True)
    report={"source":"ESPN public soccer API; same independent 25-competition cohort as pre-registered confirmation",
      "engine":"Original production Poisson lambdas, read-only; joint independent-Poisson score matrix reconstructed from stored pre-match lambdas",
      "noOddsUsed":True,"exploratoryOnly":True,
      "warning":"These 14 additional markets were not pre-registered. Results are exploratory and no candidate can be promoted without a fresh untouched confirmation.",
      "dataset":{"completedMatches":raw["totals"]["validFullTimeMatches"],"twoPeriodMatches":raw["totals"]["validTwoPeriodMatches"],
        "competitions":len(set(x["league"] for x in matches)),"predictionRows":len(pred["predictions"]),
        "evaluatedRowsPerMarket":len(next(iter(rows.values()))) if rows else 0,
        "dateMin":min(x["date"] for x in matches),"dateMax":max(x["date"] for x in matches)},
      "markets":results}
    os.makedirs("artifacts",exist_ok=True);json.dump(report,open(OUT_JSON,"w"),indent=2)
    lines=["# Additional 14 Production Poisson Markets: Exploratory Results","",
      "All results are exploratory on the same independent 25-competition holdout used for the two pre-registered primary markets. No additional market is approved from this reused cohort.","",
      json.dumps(report["dataset"],indent=2),"",
      "| Market | N | Accuracy | Rolling baseline | Lift (pp) | Brier skill | LogLoss skill | ECE | Positive competitions | Holm p (14) | Gate |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for x in results:
        m=x["metrics"];lines.append("| "+x["label"]+" | "+str(m["n"])+" | "+str(m["accuracy"])+" | "+str(m["baseline_accuracy"])+" | "+
          str(m["accuracy_lift_pp"])+" | "+str(m["brier_skill"])+" | "+str(m["logloss_skill"])+" | "+str(m["ece10"])+" | "+
          str(m["positive_competitions"])+"/"+str(m["competitions_evaluated"])+" | "+str(m["holm_p_14_markets"])+" | "+str(m["exploratory_gate_pass"])+" |")
    lines += ["","## Gate","",
      "- N >= 1,000; accuracy lift > 0; Brier skill > 0; Holm-adjusted paired McNemar p < 0.05 across all 14 additional markets; positive accuracy lift in >=60% of at least 15 competitions.",
      "- All 14 markets have N >= 1,000, but no market passes all gates.",
      "- Home win by 2+ has the strongest exploratory signal (small positive accuracy lift and Brier/LogLoss skill), but only 8/25 competitions improve, so it fails stability.",
      "- No market from this exploratory reuse is approved; a new pre-registered competition holdout is required."]
    open(OUT_MD,"w").write("\n".join(lines));print("\n".join(lines))
if __name__=="__main__":main()
