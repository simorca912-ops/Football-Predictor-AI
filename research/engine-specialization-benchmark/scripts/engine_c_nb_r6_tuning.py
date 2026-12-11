#!/usr/bin/env python3
"""Screen frozen Engine C (Negative Binomial r=6) against original Poisson.
Input: extracted historical-2500-tuning.json. Uses tuning partition only.
"""
import json, math, random, sys
from collections import defaultdict
from pathlib import Path

source = Path(sys.argv[1] if len(sys.argv) > 1 else "artifacts/historical-2500-tuning.json")
out = Path(sys.argv[2] if len(sys.argv) > 2 else "artifacts/engine-c-nb-r6-tuning-report.json")
data = json.loads(source.read_text())
rows = data["matches"]
R = 6

def pmf_poisson(lam):
    xs = [math.exp(-lam)]
    for g in range(1, 100):
        xs.append(xs[-1] * lam / g)
    z = sum(xs)
    return [x / z for x in xs]

def pmf_nb(lam):
    if not math.isfinite(lam) or lam < 0:
        raise ValueError("invalid lambda")
    if lam == 0:
        return [1.0]
    ratio = lam / (R + lam)
    p = (R / (R + lam)) ** R
    xs, cumulative = [p], p
    for g in range(200):
        if 1 - cumulative <= 1e-12:
            break
        p *= ((g + R) / (g + 1)) * ratio
        xs.append(p)
        cumulative += p
    if 1 - cumulative > 1e-12:
        raise ValueError("NB tail did not converge")
    z = sum(xs)
    return [x / z for x in xs]

def predict(lh, la, kind):
    ph, pa = (pmf_poisson(lh), pmf_poisson(la)) if kind == "poisson" else (pmf_nb(lh), pmf_nb(la))
    cells = [(h, a, x*y) for h, x in enumerate(ph) for a, y in enumerate(pa)]
    z = sum(v for _, _, v in cells)
    cells = [(h, a, v/z) for h, a, v in cells]
    over = sum(v for h, a, v in cells if h+a >= 3)
    top = sorted(cells, key=lambda x: (-x[2], x[0], x[1]))[:5]
    return {
        "home": sum(v for h,a,v in cells if h>a),
        "away": sum(v for h,a,v in cells if h<a),
        "over": over, "under": 1-over,
        "btts": sum(v for h,a,v in cells if h>0 and a>0),
        "top": [(h,a) for h,a,_ in top],
    }

def binary_metrics(ps, ys):
    n = len(ps)
    brier = sum((p-y)**2 for p,y in zip(ps,ys))/n
    ll = sum(-math.log(max(1e-9,min(1-1e-9,p if y else 1-p))) for p,y in zip(ps,ys))/n
    acc = sum((p>=.5)==bool(y) for p,y in zip(ps,ys))/n
    ece = 0.0
    for k in range(10):
        ix = [i for i,p in enumerate(ps) if k/10 <= p < (k+1)/10 or (k==9 and p==1)]
        if ix:
            ece += len(ix)/n * abs(sum(ps[i] for i in ix)/len(ix) - sum(ys[i] for i in ix)/len(ix))
    return {"brier":brier,"logLoss":ll,"accuracy":acc,"ece10":ece}

records=[]
for row in rows:
    a, b = row["actual"], row["baselinePoisson"]
    y={"home":int(a["homeGoals"]>a["awayGoals"]),
       "away":int(a["awayGoals"]>a["homeGoals"]),
       "over":int(a["totalGoals"]>=3),"under":int(a["totalGoals"]<3),
       "btts":int(a["homeGoals"]>0 and a["awayGoals"]>0)}
    rec={"y":y,"cluster":(row["predictedAt"][:10],row["leagueSlug"]),
         "actual":(a["homeGoals"],a["awayGoals"])}
    for engine, kind in (("poisson","poisson"),("engineC","nb")):
        pr=predict(b["lambdaHome"],b["lambdaAway"],kind)
        rec[engine]=pr
        rec[engine]["rank"]=next((i+1 for i,s in enumerate(pr["top"]) if s==rec["actual"]),6)
    records.append(rec)

markets=["home","away","over","under","btts"]
metrics={}
for engine in ("poisson","engineC"):
    metrics[engine]={m:binary_metrics([r[engine][m] for r in records],[r["y"][m] for r in records]) for m in markets}
    ranks=[r[engine]["rank"] for r in records]
    metrics[engine]["exactScore"]={
        "top1Hits":sum(x==1 for x in ranks),"top1Rate":sum(x==1 for x in ranks)/len(ranks),
        "top5Hits":sum(x<=5 for x in ranks),"top5Rate":sum(x<=5 for x in ranks)/len(ranks),
        "meanReciprocalRank":sum(1/x if x<=5 else 0 for x in ranks)/len(ranks),
        "rankCounts":[sum(x==i for x in ranks) for i in range(1,7)]}

clusters=defaultdict(list)
for i,r in enumerate(records):
    clusters[r["cluster"]].append(i)
groups=list(clusters.values())
rng=random.Random(20261211)
samples={k:[] for k in markets+["top5","mrr"]}
for _ in range(5000):
    idx=[i for _ in groups for i in groups[rng.randrange(len(groups))]]
    n=len(idx)
    for m in markets:
        samples[m].append(sum((records[i]["engineC"][m]-records[i]["y"][m])**2-
                              (records[i]["poisson"][m]-records[i]["y"][m])**2 for i in idx)/n)
    samples["top5"].append(sum((records[i]["engineC"]["rank"]<=5)-(records[i]["poisson"]["rank"]<=5) for i in idx)/n)
    samples["mrr"].append(sum((1/records[i]["engineC"]["rank"] if records[i]["engineC"]["rank"]<=5 else 0)-
                              (1/records[i]["poisson"]["rank"] if records[i]["poisson"]["rank"]<=5 else 0) for i in idx)/n)

def q(xs, p):
    xs=sorted(xs); x=(len(xs)-1)*p; lo=int(x); hi=min(len(xs)-1,lo+1)
    return xs[lo]+(xs[hi]-xs[lo])*(x-lo)

bootstrap={k:{"deltaCandidateMinusPoisson":sum(v)/len(v),"ci95":[q(v,.025),q(v,.975)],
              "probabilityDeltaBelowZero":sum(x<0 for x in v)/len(v)} for k,v in samples.items()}
report={
 "experiment":"Engine C Negative Binomial r=6 versus frozen original Poisson",
 "sample":{"n":len(rows),"role":data["role"],"from":rows[0]["matchDate"],"to":rows[-1]["matchDate"],
           "leagueCount":len({r["leagueSlug"] for r in rows}),"clusterCount":len(groups),
           "sha256":data["metadata"]["sha256"]},
 "method":{"engineC":"Independent Negative Binomial marginals, fixed r=6, same frozen Poisson lambdas, independent home/away goals, full score grid, no fitting.",
           "poisson":"Independent Poisson score grid recomputed from identical lambdas.",
           "bootstrap":"5,000 paired cluster resamples by (predictedAt calendar date, leagueSlug), tuning partition only.",
           "limitation":"Screening only; no candidate promotion. Selection and reserved-evaluation partitions remain unopened."},
 "metrics":metrics,"pairedBootstrap":bootstrap}
out.parent.mkdir(parents=True,exist_ok=True)
out.write_text(json.dumps(report,indent=2)+"\n")
print(json.dumps(report,indent=2))
