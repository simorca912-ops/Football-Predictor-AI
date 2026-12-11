import json, math, hashlib
from pathlib import Path
import numpy as np

ART=Path("artifacts")
DATA=ART/"historical-2500-walk-forward-dataset.json"
FEAT=ART/"historical-2500-feature-snapshots.json"
OUT=ART/"adaptive-batch-learning-2500-report.json"
DATA_SHA="ad30beb1131ab31dfe205a73d8ddd641537f075eb7cf12c7bcba6ac88fcd9015"
IDS_SHA="46580a2b639399b5fcf0eb72339e56a3cfbf199ece81c7e0afde6753118d1589"
ALPHAS=[.003,.01,.03,.1]; RHOS=[-.06,-.03,0,.03,.06]
TEMPS=[.7,.85,1.,1.15,1.3,1.5]; GAMMA=.3
MIN_HISTORY=500; GATE=0.001; BOOT=20000; SEED=20261211

def fail(s): raise RuntimeError("[ADAPTIVE_2500_ABORT] "+s)
def num(x,d=0.):
    try:
        v=float(x); return v if math.isfinite(v) else d
    except (TypeError,ValueError): return d
def ratio(x,b): return math.log(max(.05,x)/max(.05,b))
def rate(g,p,b,n): return (g+n*b)/(p+n) if p+n>0 else b
def vec(s):
    h,a,l=s["home"],s["away"],s["league"]
    lh=max(.2,num(l.get("avgHomeGoals"),1.45)); la=max(.2,num(l.get("avgAwayGoals"),1.15))
    hs,aws=h["homeSplit"],a["awaySplit"]; h5,a5=h.get("last5",[]),a.get("last5",[])
    ha=rate(num(hs["goalsFor"]),num(hs["played"]),lh,5); ac=rate(num(aws["goalsAgainst"]),num(aws["played"]),lh,5)
    aa=rate(num(aws["goalsFor"]),num(aws["played"]),la,5); hc=rate(num(hs["goalsAgainst"]),num(hs["played"]),la,5)
    h5a=rate(sum(num(x["gf"]) for x in h5),len(h5),lh,3); h5c=rate(sum(num(x["ga"]) for x in h5),len(h5),la,3)
    a5a=rate(sum(num(x["gf"]) for x in a5),len(a5),la,3); a5c=rate(sum(num(x["ga"]) for x in a5),len(a5),lh,3)
    size=max(2,num(h.get("seasonTableTeams"),18))
    rank=(num(a.get("observedSeasonRank"))-num(h.get("observedSeasonRank")))/size
    ppm=(num(h.get("pointsPerMatch"))-num(a.get("pointsPerMatch")))/3
    opp=(num(h["opponentStrength"].get("meanOpponentPointsPerMatch"),1.3)-num(a["opponentStrength"].get("meanOpponentPointsPerMatch"),1.3))/3
    elo=(num(h.get("elo"),1500)-num(a.get("elo"),1500))/400
    ho=rate(num(h.get("goalsFor")),num(h.get("playedBeforeCutoff")),lh,8)
    acg=rate(num(a.get("goalsAgainst")),num(a.get("playedBeforeCutoff")),lh,8)
    ao=rate(num(a.get("goalsFor")),num(a.get("playedBeforeCutoff")),la,8)
    hcg=rate(num(h.get("goalsAgainst")),num(h.get("playedBeforeCutoff")),la,8)
    return np.array([[ratio(ha,lh),ratio(ac,lh),elo,rank,ppm,ratio(h5a,lh),ratio(a5c,lh),opp,ratio(ho,lh),ratio(acg,lh)],
                     [ratio(aa,la),ratio(hc,la),elo,rank,ppm,ratio(a5a,la),ratio(h5c,la),opp,ratio(ao,la),ratio(hcg,la)]])
def fit(rows,snaps,side,alpha):
    k=0 if side=="home" else 1; g="homeGoals" if k==0 else "awayGoals"; lam="lambdaHome" if k==0 else "lambdaAway"
    X=np.array([vec(snaps[r["fixtureId"]])[k] for r in rows]); y=np.array([num(r["actual"][g]) for r in rows])
    off=np.log(np.maximum(.05,[num(r["baselinePoisson"][lam],.05) for r in rows]))
    mean=X.mean(0); sd=np.where(X.std(0)>1e-10,X.std(0),1.); Z=(X-mean)/sd; b=np.zeros(10); n=len(rows)
    for _ in range(100):
        mu=np.exp(np.clip(off+Z@b,-4,3)); target=np.clip(off+Z@b,-4,3)+(y-mu)/np.maximum(mu,1e-8)-off
        M=Z.T@(mu[:,None]*Z)+np.eye(10)*(2*n*alpha); nb=np.linalg.solve(M,Z.T@(mu*target))
        delta=np.max(np.abs(nb-b)); b=nb
        if delta<1e-9: break
    return mean,sd,b
def lam(row,snaps,model,side):
    k=0 if side=="home" else 1; key="lambdaHome" if k==0 else "lambdaAway"
    x=(vec(snaps[row["fixtureId"]])[k]-model[0])/model[1]
    base=max(.05,num(row["baselinePoisson"][key],.05)); eta=np.clip(math.log(base)+x@model[2],-4,3)
    return base*(math.exp(float(eta))/base)**GAMMA
def pmf(l):
    p=[math.exp(-l)]
    for i in range(1,11): p.append(p[-1]*l/i)
    return p
def rawmarkets(lh,la,rho):
    m=np.outer(pmf(lh),pmf(la))
    m[0,0]*=1-lh*la*rho; m[0,1]*=1+lh*rho; m[1,0]*=1+la*rho; m[1,1]*=1-rho
    m=np.maximum(m,0); m/=m.sum()
    return np.array([sum(m[h,a] for h in range(11) for a in range(11) if h>a),
      sum(m[h,h] for h in range(11)),sum(m[h,a] for h in range(11) for a in range(11) if h<a),
      sum(m[h,a] for h in range(11) for a in range(11) if h+a>=3),
      sum(m[h,a] for h in range(1,11) for a in range(1,11))])
def calibrate(p,t1,to,tb):
    p=p.copy(); q=np.maximum(p[:3],1e-12)**(1/t1); p[:3]=q/q.sum()
    for i,t in [(3,to),(4,tb)]:
        z=np.clip(p[i],1e-12,1-1e-12); p[i]=1/(1+math.exp(-math.log(z/(1-z))/t))
    return p
def truth(r):
    a=r["actual"]; return np.array([a["outcome"]=="1",a["outcome"]=="X",a["outcome"]=="2",a["totalGoals"]>=3,a["homeGoals"]>0 and a["awayGoals"]>0],dtype=float)
def orig(r):
    p=r["baselinePoisson"]; return np.array([p["homeWinProb"],p["drawProb"],p["awayWinProb"],p["over25Prob"],p["bttsYesProb"]])/100
def metrics(p,y):
    i=int(np.argmax(y[:3])); p=np.clip(p,1e-12,1-1e-12)
    return {"acc1":float(np.argmax(p[:3])==i),"b1":float(np.sum((p[:3]-y[:3])**2)),"ll1":-math.log(p[i]),
      "accO":float((p[3]>=.5)==bool(y[3])),"bO":float((p[3]-y[3])**2),"llO":-math.log(p[3] if y[3] else 1-p[3]),
      "accB":float((p[4]>=.5)==bool(y[4])),"bB":float((p[4]-y[4])**2),"llB":-math.log(p[4] if y[4] else 1-p[4])}
def boundary(rows,i):
    while i<len(rows) and i>0 and rows[i]["matchDate"]==rows[i-1]["matchDate"]: i+=1
    return i
def choose(prior,snaps):
    if len(prior)<MIN_HISTORY: return {"status":"warmup","active":{}}
    i=boundary(prior,int(.70*len(prior))); j=boundary(prior,int(.85*len(prior)))
    train,tune,gate=prior[:i],prior[i:j],prior[j:]
    if len(tune)<40 or len(gate)<40: return {"status":"warmup","active":{}}
    yy=np.array([truth(r) for r in tune]); best=None
    for alpha in ALPHAS:
        mh,ma=fit(train,snaps,"home",alpha),fit(train,snaps,"away",alpha)
        ls=[(lam(r,snaps,mh,"home"),lam(r,snaps,ma,"away")) for r in tune]
        for rho in RHOS:
            raw=np.array([rawmarkets(x,z,rho) for x,z in ls])
            for t1 in TEMPS:
                q=np.maximum(raw[:,:3],1e-12)**(1/t1); q/=q.sum(1,keepdims=True)
                idx=np.argmax(yy[:,:3],1); l1=-np.log(np.maximum(1e-12,q[np.arange(len(tune)),idx])).mean()
                for to in TEMPS:
                    po=np.clip(raw[:,3],1e-12,1-1e-12); po=1/(1+np.exp(-np.log(po/(1-po))/to))
                    lo=-np.log(np.maximum(1e-12,np.where(yy[:,3]>.5,po,1-po))).mean()
                    for tb in TEMPS:
                        pb=np.clip(raw[:,4],1e-12,1-1e-12); pb=1/(1+np.exp(-np.log(pb/(1-pb))/tb))
                        lb=-np.log(np.maximum(1e-12,np.where(yy[:,4]>.5,pb,1-pb))).mean()
                        loss=(l1+lo+lb)/3
                        if best is None or loss<best[0]: best=(loss,alpha,rho,t1,to,tb)
    _,alpha,rho,t1,to,tb=best
    mh,ma=fit(train,snaps,"home",alpha),fit(train,snaps,"away",alpha)
    ga,gb=[],[]
    for r in gate:
        pa=orig(r); pb=calibrate(rawmarkets(lam(r,snaps,mh,"home"),lam(r,snaps,ma,"away"),rho),t1,to,tb); y=truth(r)
        ga.append(metrics(pa,y)); gb.append(metrics(pb,y))
    active={}; delta={}
    for name,bk,lk in [("1X2","b1","ll1"),("Over25","bO","llO"),("BTTS","bB","llB")]:
        bg=float(np.mean([x[bk] for x in ga])-np.mean([x[bk] for x in gb]))
        lg=float(np.mean([x[lk] for x in ga])-np.mean([x[lk] for x in gb]))
        active[name]=bg>GATE and lg>GATE; delta[name]={"brierGain":bg,"logLossGain":lg}
    return {"status":"gated","alpha":alpha,"rho":rho,"t1":t1,"to":to,"tb":tb,"active":active,"gateDelta":delta}
def predict_batch(prior,batch,snaps,p):
    if p["status"]!="gated" or not any(p.get("active",{}).values()): return [orig(r) for r in batch]
    mh,ma=fit(prior,snaps,"home",p["alpha"]),fit(prior,snaps,"away",p["alpha"]); out=[]
    for r in batch:
        q=calibrate(rawmarkets(lam(r,snaps,mh,"home"),lam(r,snaps,ma,"away"),p["rho"]),p["t1"],p["to"],p["tb"])
        v=orig(r)
        if p["active"].get("1X2"): v[:3]=q[:3]
        if p["active"].get("Over25"): v[3]=q[3]
        if p["active"].get("BTTS"): v[4]=q[4]
        out.append(v)
    return out
def main():
    d=json.loads(DATA.read_text()); f=json.loads(FEAT.read_text()); rows=d["matches"]; ss=f["snapshots"]
    if len(rows)!=2500 or len(ss)!=2500 or d["metadata"]["sha256"]!=DATA_SHA: fail("wrong frozen cohort size/hash")
    ids=[r["fixtureId"] for r in rows]; ih=hashlib.sha256(json.dumps(ids,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()
    if ih!=IDS_SHA or f["metadata"]["canonicalCohortSha256"]!=IDS_SHA: fail("fixture cohort hash mismatch")
    snaps={s["fixtureId"]:s for s in ss}
    if len(snaps)!=2500 or set(snaps)!=set(ids): fail("A/B fixture sets differ")
    for r in rows:
        s=snaps[r["fixtureId"]]
        if any(s[k]!=r[v] for k,v in [("eventId","eventId"),("leagueSlug","leagueSlug"),("homeTeamId","homeTeamId"),("awayTeamId","awayTeamId")]): fail("fixture/team ID mismatch "+r["fixtureId"])
        kick=np.datetime64(r["matchDate"].replace("Z","")); cut=np.datetime64(s["informationCutoff"].replace("Z",""))
        if abs((kick-cut)/np.timedelta64(1,"m")-360)>1 or r["eventId"] in s["priorFixtureIds"]: fail("pre-match cutoff/history violation "+r["fixtureId"])
        probs=[r["baselinePoisson"][k] for k in ("homeWinProb","drawProb","awayWinProb","over25Prob","bttsYesProb")]
        if not all(math.isfinite(float(x)) and 0<=x<=100 for x in probs) or abs(sum(probs[:3])-100)>.25: fail("invalid frozen original probability "+r["fixtureId"])
    rows=sorted(rows,key=lambda r:(r["matchDate"],r["fixtureId"]))
    batches=[]; i=0
    while i<len(rows):
        j=min(i+100,len(rows))
        if j<len(rows):
            t=rows[j-1]["matchDate"]
            while j<len(rows) and rows[j]["matchDate"]==t: j+=1
        batches.append(rows[i:j]); i=j
    if len(batches)!=25 or sum(map(len,batches))!=2500: fail("expected 25 chronological batches")
    keys=["acc1","b1","ll1","accO","bO","llO","accB","bB","llB"]
    A=[]; B=[]; reports=[]; prior=[]; probsA=[]; probsB=[]; ys=[]
    for n,batch in enumerate(batches,1):
        p=choose(prior,snaps); pa=[orig(r) for r in batch]; pb=predict_batch(prior,batch,snaps,p)
        ma=[metrics(x,truth(r)) for x,r in zip(pa,batch)]; mb=[metrics(x,truth(r)) for x,r in zip(pb,batch)]
        A+=ma; B+=mb; probsA+=pa; probsB+=pb; ys += [truth(r) for r in batch]
        avg=lambda z:{k:float(np.mean([x[k] for x in z])) for k in keys}
        reports.append({"batch":n,"matches":len(batch),"priorMatches":len(prior),"learnerStatus":p["status"],
          "activeMarkets":p.get("active",{}),"gateDelta":p.get("gateDelta",{}),"original":avg(ma),"adaptive":avg(mb)})
        print("[BATCH]",json.dumps({"batch":n,"matches":len(batch),"prior":len(prior),"active":p.get("active",{})}))
        prior.extend(batch) # only reveal results after this batch is fully predicted
    if len(A)!=2500 or len(B)!=2500: fail("not exactly 2,500 paired predictions")
    av={k:float(np.mean([x[k] for x in A])) for k in keys}; bv={k:float(np.mean([x[k] for x in B])) for k in keys}
    rng=np.random.default_rng(SEED); ix=rng.integers(0,2500,size=(BOOT,2500)); ci={}
    for k in keys:
        delta=np.array([B[i][k]-A[i][k] for i in range(2500)]); samples=delta[ix].mean(1)
        ci[k]={"B_minus_A":float(delta.mean()),"fixtureBootstrapCI95":[float(np.quantile(samples,.025)),float(np.quantile(samples,.975))]}
    # Matches on the same UTC calendar date are correlated. Add a date-cluster
    # bootstrap so a busy matchday is resampled as one unit, not as independent fixtures.
    date_keys=[r["matchDate"][:10] for r in rows]
    unique_dates=list(dict.fromkeys(date_keys))
    date_index={day:i for i,day in enumerate(unique_dates)}
    counts=np.zeros(len(unique_dates),dtype=float)
    day_sums={k:np.zeros(len(unique_dates),dtype=float) for k in keys}
    for i,day in enumerate(date_keys):
        di=date_index[day]; counts[di]+=1
        for k in keys: day_sums[k][di]+=B[i][k]-A[i][k]
    crng=np.random.default_rng(SEED+1)
    cix=crng.integers(0,len(unique_dates),size=(BOOT,len(unique_dates)))
    clustered={}
    sampled_counts=counts[cix].sum(axis=1)
    for k in keys:
        samples=day_sums[k][cix].sum(axis=1)/sampled_counts
        delta=np.array([B[i][k]-A[i][k] for i in range(2500)])
        clustered[k]={"B_minus_A":float(delta.mean()),
          "dateClusterBootstrapCI95":[float(np.quantile(samples,.025)),float(np.quantile(samples,.975))]}
    # ECE, ten bins; multiclass 1X2 is averaged over its three one-vs-rest probabilities.
    def ece(p,y):
        z=0.
        for lo in np.linspace(0,1,11)[:-1]:
            hi=lo+.1; mask=(p>=lo)&((p<hi) if hi<1 else (p<=hi))
            if mask.any(): z+=mask.mean()*abs(p[mask].mean()-y[mask].mean())
        return float(z)
    ap,bp,yy=np.asarray(probsA),np.asarray(probsB),np.asarray(ys)
    cal={"1X2":{"original":float(np.mean([ece(ap[:,k],yy[:,k]) for k in range(3)])),"adaptive":float(np.mean([ece(bp[:,k],yy[:,k]) for k in range(3)]))},
         "Over25":{"original":ece(ap[:,3],yy[:,3]),"adaptive":ece(bp[:,3],yy[:,3])},
         "BTTS":{"original":ece(ap[:,4],yy[:,4]),"adaptive":ece(bp[:,4],yy[:,4])}}
    report={"status":"SEQUENTIAL_ADAPTIVE_2500_COMPLETE","researchOnly":True,"productionChanged":False,"originalEngineFrozen":True,
      "promotionDecision":"NO_PROMOTION_REQUIRES_PROSPECTIVE_CONFIRMATION",
      "cohort":{"matches":2500,"uniqueFixtures":len(set(ids)),"fixtureIdsSha256":ih,"datasetSha256":DATA_SHA,
        "featureCohortSha256":IDS_SHA,"dateFrom":rows[0]["matchDate"],"dateTo":rows[-1]["matchDate"],"leagueCount":len(set(r["leagueSlug"] for r in rows))},
      "protocol":{"batches":25,"targetBatchSize":100,"actualBatchSizes":[len(x) for x in batches],
        "sameKickoffNeverSplit":True,"predictionBeforeSettlement":True,"resultsRevealedAfterBatch":True,
        "training":"cumulative prior batches only; chronological 70/15/15 fit/tune/independent-gate",
        "minimumHistory":MIN_HISTORY,"marketGate":"per-market activation requires >0.001 improvement in both Brier and Log Loss on untouched gate slice",
        "markets":["Home Win","Draw","Away Win","Over 2.5","BTTS"],
        "candidate":"directional Poisson residual GLM + Dixon-Coles + market-specific temperature calibration"},
      "original":av,"adaptive":bv,
      "pairedBootstrap":{"replicates":BOOT,"seed":SEED,"unit":"paired fixture","deltas":ci},
      "dateClusterBootstrap":{"replicates":BOOT,"seed":SEED+1,"unit":"UTC calendar date; all fixtures on each sampled date resampled together",
        "uniqueDates":len(unique_dates),"deltas":clustered},
      "calibrationECE":cal,"batches":reports,
      "perMatchPredictions":[{"fixtureId":r["fixtureId"],"matchDate":r["matchDate"],
        "originalProbabilities":ap.tolist()[i],"adaptiveProbabilities":bp.tolist()[i],"actual":yy.tolist()[i]}
        for i,r in enumerate(rows)],
      "limitations":["Historical chronological replay, not prospective live trial.",
        "Earlier research used overlapping historical fixtures; findings are exploratory.",
        "Simultaneous kickoff groups are never split, so batch sizes vary around 100."]}
    OUT.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print("[SUMMARY]",json.dumps({"original":av,"adaptive":bv,"pairedBootstrap":ci,"ECE":cal,"decision":report["promotionDecision"]}))
if __name__=="__main__": main()
