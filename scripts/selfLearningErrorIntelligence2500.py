import json, math, hashlib, sys
from pathlib import Path
from datetime import datetime, timezone
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import adaptiveBatchLearning2500 as base

ART=Path("artifacts")
OUT=ART/"self-learning-error-intelligence-2500-report.json"
BOOT=20000
SEED=20261212
HALF_LIFE_DAYS=180.0
GLOBAL_SHRINK=80.0
LEAGUE_SHRINK=35.0
CONTEXT_SHRINK=30.0
MAX_CORRECTION=0.12
MIN_CONTEXT_WEIGHT=25.0
METRICS=["acc1","b1","ll1","accO","bO","llO","accB","bB","llB"]

def date_of(value):
    return datetime.fromisoformat(value.replace("Z","+00:00"))

def weighted_bias(records, side, target_date, predicate=None):
    selected=[]
    for r in records:
        if r["side"] != side or (predicate and not predicate(r)):
            continue
        age=max(0.0,(target_date-date_of(r["matchDate"])).total_seconds()/86400.0)
        w=2.0**(-age/HALF_LIFE_DAYS)
        selected.append((r["residual"],w))
    sw=sum(w for _,w in selected)
    if sw<=0: return 0.0,0.0
    return sum(x*w for x,w in selected)/sw,sw

def context_bucket(lam):
    if lam<1.0: return "low"
    if lam<1.6: return "mid"
    return "high"

def learned_correction(memory, league, side, lam, target_date):
    global_mean,global_n=weighted_bias(memory,side,target_date)
    global_c=global_mean*global_n/(global_n+GLOBAL_SHRINK)
    league_mean,league_n=weighted_bias(memory,side,target_date,lambda r:r["leagueSlug"]==league)
    league_c=league_mean*league_n/(league_n+LEAGUE_SHRINK)
    ctx=context_bucket(lam)
    ctx_mean,ctx_n=weighted_bias(memory,side,target_date,
        lambda r:r["leagueSlug"]==league and r["lambdaBucket"]==ctx)
    context_c=ctx_mean*ctx_n/(ctx_n+CONTEXT_SHRINK) if ctx_n>=MIN_CONTEXT_WEIGHT else 0.0
    # Hierarchical correction: broad prior + shrunken league/context residual.
    correction=global_c+league_c+context_c
    return float(np.clip(correction,-MAX_CORRECTION,MAX_CORRECTION)),{
        "globalEffectiveN":global_n,"leagueEffectiveN":league_n,
        "contextEffectiveN":ctx_n,"globalCorrection":global_c,
        "leagueCorrection":league_c,"contextCorrection":context_c}

def b_lambdas(rows, snaps, params):
    if params["status"]!="gated":
        return [(max(.05,base.num(r["baselinePoisson"].get("lambdaHome"),1.35)),
                 max(.05,base.num(r["baselinePoisson"].get("lambdaAway"),1.10))) for r in rows]
    mh=base.fit(rows,snaps,"home",params["alpha"])
    ma=base.fit(rows,snaps,"away",params["alpha"])
    return [(base.lam(r,snaps,mh,"home"),base.lam(r,snaps,ma,"away")) for r in rows]

def ece(p,y):
    total=0.0
    for lo in np.linspace(0,1,11)[:-1]:
        hi=lo+.1
        mask=(p>=lo)&((p<hi) if hi<1 else (p<=hi))
        if mask.any(): total+=mask.mean()*abs(p[mask].mean()-y[mask].mean())
    return float(total)

def summarize(rows, pa, pb, pc):
    y=np.asarray([base.truth(r) for r in rows])
    arrays=[np.asarray(x) for x in (pa,pb,pc)]
    def scores(p):
        ms=[base.metrics(a,b) for a,b in zip(p,y)]
        return {k:float(np.mean([m[k] for m in ms])) for k in METRICS}
    cal={}
    for label,p in zip(("A_original","B_previous_adaptive","C_self_learning"),arrays):
        cal[label]={
          "1X2":float(np.mean([ece(p[:,i],y[:,i]) for i in range(3)])),
          "Over25":ece(p[:,3],y[:,3]),"BTTS":ece(p[:,4],y[:,4])}
    return {"A_original":scores(arrays[0]),"B_previous_adaptive":scores(arrays[1]),
            "C_self_learning":scores(arrays[2]),"ECE":cal}

def bootstrap(rows, pb, pc):
    mb=[base.metrics(p,base.truth(r)) for p,r in zip(pb,rows)]
    mc=[base.metrics(p,base.truth(r)) for p,r in zip(pc,rows)]
    dates=[r["matchDate"][:10] for r in rows]
    unique=list(dict.fromkeys(dates)); bydate={d:[] for d in unique}
    for i,d in enumerate(dates): bydate[d].append(i)
    rng=np.random.default_rng(SEED)
    ix=rng.integers(0,len(rows),size=(BOOT,len(rows)))
    dix=rng.integers(0,len(unique),size=(BOOT,len(unique)))
    result={}
    for key in METRICS:
        delta=np.array([mc[i][key]-mb[i][key] for i in range(len(rows))])
        fixture=delta[ix].mean(1)
        ds=np.array([sum(delta[i] for i in bydate[d]) for d in unique],dtype=float)
        counts=np.array([len(bydate[d]) for d in unique],dtype=float)
        den=counts[dix].sum(1)
        clustered=ds[dix].sum(1)/den
        result[key]={"C_minus_B":float(delta.mean()),
          "fixtureBootstrapCI95":[float(np.quantile(fixture,.025)),float(np.quantile(fixture,.975))],
          "dateClusterBootstrapCI95":[float(np.quantile(clustered,.025)),float(np.quantile(clustered,.975))]}
    return result

def main():
    d=json.loads((ART/"historical-2500-walk-forward-dataset.json").read_text())
    f=json.loads((ART/"historical-2500-feature-snapshots.json").read_text())
    rows=d["matches"]; snapshots=f["snapshots"]
    ids=[r["fixtureId"] for r in rows]
    digest=hashlib.sha256(json.dumps(ids,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()
    if len(rows)!=2500 or len(set(ids))!=2500 or len(snapshots)!=2500: raise RuntimeError("Frozen cohort must contain exactly 2,500 unique fixtures.")
    if d["metadata"]["sha256"]!=base.DATA_SHA or digest!=base.IDS_SHA or f["metadata"]["canonicalCohortSha256"]!=digest:
        raise RuntimeError("Frozen cohort hash mismatch.")
    snaps={s["fixtureId"]:s for s in snapshots}
    if set(snaps)!=set(ids): raise RuntimeError("Feature snapshot fixture set mismatch.")
    rows=sorted(rows,key=lambda r:(r["matchDate"],r["fixtureId"]))
    batches=[]; i=0
    while i<len(rows):
        j=min(i+100,len(rows))
        if j<len(rows):
            day=rows[j-1]["matchDate"]
            while j<len(rows) and rows[j]["matchDate"]==day: j+=1
        batches.append(rows[i:j]); i=j
    if len(batches)!=25: raise RuntimeError("Expected 25 chronological batches.")

    prior=[]; memory=[]
    all_a=[]; all_b=[]; all_c=[]; batch_reports=[]
    diagnostics={"home":{"underestimated":0,"overestimated":0,"near":0},
                 "away":{"underestimated":0,"overestimated":0,"near":0}}
    correction_rows=[]
    for batch_no,batch in enumerate(batches,1):
        params=base.choose(prior,snaps)
        pa=[base.orig(r) for r in batch]
        pb=base.predict_batch(prior,batch,snaps,params)
        lambdas=b_lambdas(prior,snaps,params) if False else None
        # B's current fitted goal model is trained only on already settled batches.
        if params["status"]=="gated":
            mh=base.fit(prior,snaps,"home",params["alpha"])
            ma=base.fit(prior,snaps,"away",params["alpha"])
            lambdas=[(base.lam(r,snaps,mh,"home"),base.lam(r,snaps,ma,"away")) for r in batch]
        else:
            lambdas=[(max(.05,base.num(r["baselinePoisson"].get("lambdaHome"),1.35)),
                      max(.05,base.num(r["baselinePoisson"].get("lambdaAway"),1.10))) for r in batch]
        pc=[]
        for r,(lh,la),p_b in zip(batch,lambdas,pb):
            dt=date_of(r["matchDate"]); league=r["leagueSlug"]
            ch,dh=learned_correction(memory,league,"home",lh,dt)
            ca,da=learned_correction(memory,league,"away",la,dt)
            corrected_h=max(.05,lh*math.exp(ch)); corrected_a=max(.05,la*math.exp(ca))
            p_c=p_b.copy()
            if params["status"]=="gated":
                q=base.calibrate(base.rawmarkets(corrected_h,corrected_a,params["rho"]),
                                 params["t1"],params["to"],params["tb"])
                if params.get("active",{}).get("1X2"): p_c[:3]=q[:3]
                if params.get("active",{}).get("Over25"): p_c[3]=q[3]
                if params.get("active",{}).get("BTTS"): p_c[4]=q[4]
            pc.append(p_c)
            correction_rows.append({"fixtureId":r["fixtureId"],"homeCorrection":ch,"awayCorrection":ca,
              "homeMemory":dh,"awayMemory":da})
        all_a.extend(pa); all_b.extend(pb); all_c.extend(pc)
        # Reveal outcomes only after all A/B/C predictions for this entire kickoff-safe batch exist.
        for r,(lh,la) in zip(batch,lambdas):
            for side,pred,actual in (("home",lh,base.num(r["actual"]["homeGoals"])),
                                     ("away",la,base.num(r["actual"]["awayGoals"]))):
                residual=actual-pred
                label="underestimated" if residual>.5 else ("overestimated" if residual<-.5 else "near")
                diagnostics[side][label]+=1
                memory.append({"fixtureId":r["fixtureId"],"matchDate":r["matchDate"],
                    "leagueSlug":r["leagueSlug"],"side":side,"lambda":pred,
                    "lambdaBucket":context_bucket(pred),"actualGoals":actual,"residual":residual,
                    "diagnosis":label})
        prior.extend(batch)
        batch_reports.append({"batch":batch_no,"matches":len(batch),"priorSettledMatches":len(prior)-len(batch),
          "learnerState":params["status"],"activeMarkets":params.get("active",{}),
          "diagnosedResiduals":len(batch)*2,"memoryEntriesAfterSettlement":len(memory)})
        print("[SELF_LEARNING_BATCH]",json.dumps(batch_reports[-1]))

    if not (len(all_a)==len(all_b)==len(all_c)==2500): raise RuntimeError("Prediction count mismatch.")
    totals=summarize(rows,all_a,all_b,all_c)
    ci=bootstrap(rows,all_b,all_c)
    gates={}
    for market,keys in (("1X2",("b1","ll1")),("Over25",("bO","llO")),("BTTS",("bB","llB"))):
        intervals=[ci[k]["dateClusterBootstrapCI95"] for k in keys]
        # Lower scores are better; a wholly negative C-B interval is required on both metrics.
        gates[market]=all(hi<0 for lo,hi in intervals)
    promoted=any(gates.values())
    report={"status":"SELF_LEARNING_ERROR_INTELLIGENCE_2500_COMPLETE","researchOnly":True,
      "productionChanged":False,"originalEngineFrozen":True,
      "cohort":{"matches":2500,"uniqueFixtures":len(set(ids)),"fixtureIdsSha256":digest,
        "datasetSha256":base.DATA_SHA,"dateFrom":rows[0]["matchDate"],"dateTo":rows[-1]["matchDate"],
        "leagues":len(set(r["leagueSlug"] for r in rows))},
      "protocol":{"sameExact2500FixturesForA_B_C":True,"batches":25,"sameKickoffNeverSplit":True,
        "predictionsBeforeOutcomeReveal":True,"B":"Previous adaptive residual-Poisson learner, unchanged.",
        "C":"B plus online hierarchical residual memory and per-match error diagnosis.",
        "memory":"Prior B goal residuals only; global, league-side, and league/lambda-band corrections; 180-day half-life; shrinkage; correction capped at +/-0.12 expected goals.",
        "diagnostics":["attack/defense residual direction","league and home/away context","expected-goal band","market-level scoring metrics"],
        "markets":["Home Win","Draw","Away Win","Over 2.5","BTTS"],
        "noSameBatchLearning":True,"memoryUpdatedAfterWholeBatch":True},
      "overall":totals,"C_minus_B_bootstrap":ci,"perMarketDateClusterGate":gates,
      "promotionDecision":"RESEARCH_CANDIDATE_ONLY_REQUIRES_NEW_SEALED_VALIDATION" if promoted else "NO_PROMOTION",
      "diagnostics":diagnostics,"batches":batch_reports,
      "perMatchPredictions":[{"fixtureId":r["fixtureId"],"matchDate":r["matchDate"],
        "A":all_a[i].tolist(),"B":all_b[i].tolist(),"C":all_c[i].tolist(),
        "actual":base.truth(r).tolist()} for i,r in enumerate(rows)],
      "corrections":correction_rows,
      "limitations":["Historical replay, not prospective live evidence.",
        "This is an ablation: C is compared with the previous B on identical fixtures; A remains the fixed control.",
        "No change to production or original Poisson."] }
    OUT.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print("[SELF_LEARNING_SUMMARY]",json.dumps({"overall":totals,"dateClusterCI":ci,"gates":gates,"decision":report["promotionDecision"]}))

if __name__=="__main__": main()
