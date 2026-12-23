import json, os
from datetime import datetime

A="artifacts/production-poisson-fourth-all-market-exploration.json"
B="artifacts/production-poisson-fourth-derived-market-exploration.json"
OUT="artifacts/production-poisson-fourth-combined-market-exploration.json"
MD="artifacts/production-poisson-fourth-combined-market-exploration.md"

def holm(pvals):
    order=sorted(range(len(pvals)),key=lambda i:pvals[i]);out=[None]*len(pvals);running=0.0
    for rank,i in enumerate(order):
        running=max(running,min(1.0,(len(pvals)-rank)*pvals[i]));out[i]=running
    return out

def main():
    a=json.load(open(A));b=json.load(open(B))
    rows=[]
    for x in a["markets"]:
        m=x["metrics"]
        rows.append({"market":x["market"],"label":x["label"],"family":"core_30",
          "n":m["n"],"accuracy":m["accuracy"],"baseline":m["rolling_baseline_accuracy"],
          "lift_pp":m["accuracy_lift_pp"],"brier_skill":m["brier_skill"],"logloss_skill":m["logloss_skill"],
          "ece":m["ece10"],"positive":m["positive_competitions"],"competitions":m["competitions_evaluated"],
          "p":m["mcnemar_p_improvement"]})
    for x in b["markets"]:
        m=x["metrics"]
        rows.append({"market":x["market"],"label":x["label"],"family":"derived_14",
          "n":m["n"],"accuracy":m["accuracy"],"baseline":m["baseline_accuracy"],
          "lift_pp":m["accuracy_lift_pp"],"brier_skill":m["brier_skill"],"logloss_skill":m["logloss_skill"],
          "ece":m["ece10"],"positive":m["positive_competitions"],"competitions":m["competitions_evaluated"],
          "p":m["mcnemar_p"]})
    adjusted=holm([x["p"] for x in rows])
    for x,p in zip(rows,adjusted):
        x["holm_p_combined_44"]=round(p,6)
        x["positive_competition_rate"]=x["positive"]/x["competitions"] if x["competitions"] else None
        x["exploratory_gate_pass"]=bool(x["n"]>=1000 and x["lift_pp"]>0 and x["brier_skill"] is not None and
          x["brier_skill"]>0 and p<.05 and x["competitions"]>=15 and
          x["positive_competition_rate"] is not None and x["positive_competition_rate"]>=.60)
    rows.sort(key=lambda x:(x["brier_skill"] if x["brier_skill"] is not None else -9),reverse=True)
    selector=a.get("bestMarketPerFixtureSelector")
    report={"generatedAt":datetime.utcnow().isoformat()+"Z","source":"ESPN public soccer API only",
      "cohort":"Fourth independent competition cohort; reused for 30 core and 14 derived exploratory market tests",
      "noOddsUsed":True,"exploratoryOnly":True,"hypotheses":len(rows),
      "warning":"All 44 hypotheses are adjusted together with Holm. Results are exploratory, not pre-registered confirmation. Period 1/2 labels remain unverified as halves.",
      "dataset":a["dataset"],"bestMarketPerFixtureSelector":selector,"markets":rows}
    json.dump(report,open(OUT,"w"),indent=2)
    lines=["# Fourth Cohort: Combined 44-Market Exploration","",
      "All 44 hypotheses are Holm-adjusted together. The cohort is reused only for exploration; no market other than the two pre-registered primary/control markets receives a confirmation claim.","",
      json.dumps(report["dataset"],indent=2),"",
      "| Market | N | Accuracy | Baseline | Lift pp | Brier skill | LogLoss skill | ECE | Positive comps | Holm p (44) | Gate |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for x in rows:
        lines.append("| "+x["label"]+" | "+str(x["n"])+" | "+str(x["accuracy"])+" | "+str(x["baseline"])+" | "+
          str(x["lift_pp"])+" | "+str(x["brier_skill"])+" | "+str(x["logloss_skill"])+" | "+str(x["ece"])+" | "+
          str(x["positive"])+"/"+str(x["competitions"])+" | "+str(x["holm_p_combined_44"])+" | "+str(x["exploratory_gate_pass"])+" |")
    if selector:
        lines += ["","## Best-market-per-fixture selector","",
          "Accuracy: "+str(selector["accuracy"])+"; selected-market baseline: "+str(selector["same_selected_market_baseline_accuracy"])+"; lift: "+str(selector["lift_pp"])+" pp; paired p: "+str(selector["mcnemar_p_improvement"])+".",
          "The selector is not validated unless it beats the baseline for the exact market it selects."]
    lines += ["","## Gate","",
      "- N >= 1,000, positive accuracy lift and Brier skill, Holm p < 0.05 across all 44 hypotheses.",
      "- Positive lift in >=60% of at least 15 evaluable competitions.",
      "- Passing an exploratory gate does not approve a market; it requires a new pre-registered untouched confirmation.",
      "- No odds, implied odds, bookmaker data, fitting or tuning."]
    open(MD,"w").write("\n".join(lines));print("\n".join(lines))
if __name__=="__main__":main()
