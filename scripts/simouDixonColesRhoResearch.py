import json, math, random
from pathlib import Path

SRC=Path("artifacts/historical-2500-tuning.json")
OUT=Path("artifacts/simou-dixon-coles-rho-tuning-report.json")
N=1499; G=24; REPS=5000; SEED=20261209
KEYS=["top1","top5","mrr","llExact","brierExact","brier1x2","ll1x2","brierO","llO","brierB","llB"]

def die(msg): raise RuntimeError("[SIMOU_DIXON_COLES_ABORT] "+msg)
def pmf(mu):
    if not math.isfinite(mu) or not 0<mu<=10: die("invalid Poisson lambda")
    return [math.exp(-mu+g*math.log(mu)-math.lgamma(g+1)) for g in range(G+1)]
def tau(h,a,lh,la,r):
    if h==0 and a==0:return 1-lh*la*r
    if h==0 and a==1:return 1+lh*r
    if h==1 and a==0:return 1+la*r
    if h==1 and a==1:return 1-r
    return 1
def fit(train):
    obs=[]
    for x in train:
        h,a=int(x["actual"]["homeGoals"]),int(x["actual"]["awayGoals"])
        lh,la=float(x["baselinePoisson"]["lambdaHome"]),float(x["baselinePoisson"]["lambdaAway"])
        if not(0<=h<=G and 0<=a<=G and 0<lh<=10 and 0<la<=10):die("invalid training row "+x["fixtureId"])
        obs.append((h,a,lh,la))
    def nll(r):
        z=0.
        for h,a,lh,la in obs:
            t=tau(h,a,lh,la,r)
            if t<=0:return 1e100
            z-=(-lh+h*math.log(lh)-math.lgamma(h+1)-la+a*math.log(la)-math.lgamma(a+1)+math.log(t))
        return z
    lo,hi=-.15,.15; q=(math.sqrt(5)-1)/2
    x1=hi-q*(hi-lo); x2=lo+q*(hi-lo); f1,f2=nll(x1),nll(x2)
    for _ in range(120):
        if f1<=f2:hi,x2,f2=x2,x1,f1;x1=hi-q*(hi-lo);f1=nll(x1)
        else:lo,x1,f1=x1,x2,f2;x2=lo+q*(hi-lo);f2=nll(x2)
    r=(lo+hi)/2
    return r if nll(r)<nll(0) else 0.

def score(x,r):
    lh,la=float(x["baselinePoisson"]["lambdaHome"]),float(x["baselinePoisson"]["lambdaAway"])
    hg,ag=int(x["actual"]["homeGoals"]),int(x["actual"]["awayGoals"])
    if not(0<=hg<=G and 0<=ag<=G):die("score outside grid "+x["fixtureId"])
    hp,ap=pmf(lh),pmf(la)
    m=[[hp[h]*ap[a]*tau(h,a,lh,la,r) for a in range(G+1)] for h in range(G+1)]
    if any(not math.isfinite(v) or v< -1e-12 for row in m for v in row):die("invalid matrix")
    mass=sum(map(sum,m))
    if mass<=0:die("empty matrix")
    m=[[v/mass for v in row] for row in m]
    ranked=sorted(((m[h][a],h,a) for h in range(G+1) for a in range(G+1)),key=lambda z:(-z[0],-z[1],-z[2]))
    rank=next((i+1 for i,(_,h,a) in enumerate(ranked) if (h,a)==(hg,ag)),(G+1)**2+1)
    pe=max(1e-15,m[hg][ag])
    ph=sum(m[h][a] for h in range(G+1) for a in range(G+1) if h>a)
    pd=sum(m[g][g] for g in range(G+1)); pa=max(0,1-ph-pd)
    po=sum(m[h][a] for h in range(G+1) for a in range(G+1) if h+a>=3)
    pb=sum(m[h][a] for h in range(1,G+1) for a in range(1,G+1))
    oi=0 if hg>ag else 1 if hg==ag else 2; pv=[ph,pd,pa]
    y=[float(i==oi) for i in range(3)]; yo=float(hg+ag>=3); yb=float(hg>0 and ag>0)
    return dict(top1=float(rank==1),top5=float(rank<=5),mrr=1/rank if rank<=5 else 0,rank=rank,
      llExact=-math.log(pe),brierExact=sum(v*v for row in m for v in row)-2*pe+1,
      brier1x2=sum((v-w)**2 for v,w in zip(pv,y)),ll1x2=-math.log(max(1e-15,pv[oi])),
      brierO=(po-yo)**2,llO=-math.log(max(1e-15,po if yo else 1-po)),
      brierB=(pb-yb)**2,llB=-math.log(max(1e-15,pb if yb else 1-pb)))
def summary(ps):
    if not ps:die("empty validation")
    n=len(ps); d={k:round(sum(p[k] for p in ps)/n,6) for k in KEYS}
    d["rankCounts"]=[sum(p["rank"]==i for p in ps) for i in range(1,6)]+[sum(p["rank"]>5 for p in ps)]
    d["n"]=n;return d
def bound(rows,i):
    while i<len(rows) and rows[i]["matchDate"]==rows[i-1]["matchDate"]:i+=1
    return i
def pct(v,p):
    v=sorted(v); x=(len(v)-1)*p; a=int(x); b=math.ceil(x)
    return v[a] if a==b else v[a]*(b-x)+v[b]*(x-a)
def main():
    d=json.loads(SRC.read_text())
    if d.get("role")!="TUNING_ONLY":die("input is not TUNING_ONLY")
    rows=sorted(d.get("matches",[]),key=lambda x:(x["matchDate"],x["fixtureId"]))
    ids=[x["fixtureId"] for x in rows]
    if len(rows)!=N or len(set(ids))!=N:die("tuning cohort count/uniqueness mismatch")
    for x in rows:
        if x.get("predictedAt") and x["predictedAt"]>=x["matchDate"]:die("prediction timestamp after kickoff")
    starts=[bound(rows,i) for i in (900,1100,1300)]
    if not starts[0]<starts[1]<starts[2]<len(rows):die("invalid fold boundaries")
    folds=[]; base=[]; dc=[]; pairs=[]
    for j,start in enumerate(starts):
        end=starts[j+1] if j+1<len(starts) else len(rows); tr,va=rows[:start],rows[start:end]
        if tr[-1]["matchDate"]>=va[0]["matchDate"]:die("chronology/same kickoff split")
        rho=fit(tr); p=[score(x,0) for x in va]; c=[score(x,rho) for x in va]
        folds.append(dict(fold=j+1,trainingMatches=len(tr),validationMatches=len(va),trainingThrough=tr[-1]["matchDate"],validationFrom=va[0]["matchDate"],validationThrough=va[-1]["matchDate"],rhoMle=round(rho,8),poisson=summary(p),dixonColes=summary(c)))
        base+=p;dc+=c;pairs+=list(zip(p,c))
    rng=random.Random(SEED); boots={k:[] for k in KEYS}; n=len(pairs)
    for _ in range(REPS):
        sample=[pairs[rng.randrange(n)] for _ in range(n)]
        for k in KEYS:boots[k].append(sum(c[k]-p[k] for p,c in sample)/n)
    ci={k:[round(pct(v,.025),6),round(pct(v,.975),6)] for k,v in boots.items()}
    sweep=[]
    for factor in (.25,.5,.75,1.,1.25):
        pred=[]
        for j,start in enumerate(starts):
            end=starts[j+1] if j+1<len(starts) else len(rows)
            pred += [score(x,fit(rows[:start])*factor) for x in rows[start:end]]
        sweep.append(dict(rhoShrinkageFactor=factor,metrics=summary(pred)))
    report=dict(status="SIMOU_DIXON_COLES_RHO_TUNING_ONLY_COMPLETE",researchOnly=True,productionChanged=False,selectionRead=False,reservedEvaluationRead=False,
      cohort=dict(tuningMatches=len(rows),validationMatches=n,sameKickoffNeverSplit=True,chronologicalWalkForward=True),
      method=dict(challenger="Dixon-Coles low-score dependence correction",lambdaHandling="Original Poisson lambdas unchanged",rhoFit="Maximum likelihood on earlier training prefix only; bounded [-0.15,0.15]",folds="Expanding chronological prefixes at 900,1100,1300; same kickoff grouped",scoreGrid="0..24 goals/team; normalized",bootstrap=dict(replicates=REPS,seed=SEED,unit="paired fixture"),shrinkageSensitivity="Exploratory only; not selected from validation"),
      folds=folds,aggregatePoisson=summary(base),aggregateDixonColes=summary(dc),pairedDeltaDixonColesMinusPoisson95CI=ci,exploratoryRhoShrinkageSweep=sweep,decision="INCONCLUSIVE_NO_PROMOTION")
    OUT.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print("[SIMOU_DIXON_COLES_TUNING_COMPLETE] "+json.dumps(dict(n=n,rho=[f["rhoMle"] for f in folds],poissonTop1=report["aggregatePoisson"]["top1"],dcTop1=report["aggregateDixonColes"]["top1"],poissonTop5=report["aggregatePoisson"]["top5"],dcTop5=report["aggregateDixonColes"]["top5"],ci=ci,decision=report["decision"])))
if __name__=="__main__":main()
