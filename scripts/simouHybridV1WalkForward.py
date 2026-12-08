#!/usr/bin/env python3
"""Research-only challenger. Production Poisson is never modified."""
import json, math, random
from pathlib import Path
A=Path('artifacts'); HASH='ad30beb1131ab31dfe205a73d8ddd641537f075eb7cf12c7bcba6ac88fcd9015'
ALPHA=.0003; GAMMA=.3; BOOT=2000; SEED=20261208
H_NAMES=['home_venue_attack','away_venue_concession','elo_diff','rank_diff','ppm_diff','home_last5_attack','away_last5_concession','opponent_strength_diff','home_overall_attack','away_overall_concession']
A_NAMES=['away_venue_attack','home_venue_concession','elo_diff','rank_diff','ppm_diff','away_last5_attack','home_last5_concession','opponent_strength_diff','away_overall_attack','home_overall_concession']
def fail(s): raise RuntimeError('[SIMOU_HYBRID_ABORT] '+s)
def load(n):
 p=A/n
 if not p.exists(): fail('missing '+str(p))
 return json.loads(p.read_text())
def num(x,d=0):
 try: v=float(x); return v if math.isfinite(v) else d
 except (TypeError,ValueError): return d
def ratio(x,b): return math.log(max(.05,x)/max(.05,b))
def rate(g,p,b,s): return (g+s*b)/(p+s) if p+s>0 else b
def features(r,s):
 h,a,l=s['home'],s['away'],s['league']; lh=max(.2,num(l.get('avgHomeGoals'),1.45)); la=max(.2,num(l.get('avgAwayGoals'),1.15)); hs=h['homeSplit']; aws=a['awaySplit']
 ha=rate(num(hs['goalsFor']),num(hs['played']),lh,5); ac=rate(num(aws['goalsAgainst']),num(aws['played']),lh,5)
 aa=rate(num(aws['goalsFor']),num(aws['played']),la,5); hc=rate(num(hs['goalsAgainst']),num(hs['played']),la,5)
 h5,a5=h.get('last5',[]),a.get('last5',[])
 h5a=rate(sum(num(x['gf']) for x in h5),len(h5),lh,3);h5c=rate(sum(num(x['ga']) for x in h5),len(h5),la,3)
 a5a=rate(sum(num(x['gf']) for x in a5),len(a5),la,3);a5c=rate(sum(num(x['ga']) for x in a5),len(a5),lh,3)
 size=max(2,num(h.get('seasonTableTeams'),18)); rank=(num(a.get('observedSeasonRank'))-num(h.get('observedSeasonRank')))/size
 ppm=(num(h.get('pointsPerMatch'))-num(a.get('pointsPerMatch')))/3
 opp=(num(h['opponentStrength'].get('meanOpponentPointsPerMatch'),1.3)-num(a['opponentStrength'].get('meanOpponentPointsPerMatch'),1.3))/3
 elo=(num(h.get('elo'),1500)-num(a.get('elo'),1500))/400
 ho=rate(num(h.get('goalsFor')),num(h.get('playedBeforeCutoff')),lh,8); aoC=rate(num(a.get('goalsAgainst')),num(a.get('playedBeforeCutoff')),lh,8)
 ao=rate(num(a.get('goalsFor')),num(a.get('playedBeforeCutoff')),la,8); hoC=rate(num(h.get('goalsAgainst')),num(h.get('playedBeforeCutoff')),la,8)
 return ([ratio(ha,lh),ratio(ac,lh),elo,rank,ppm,ratio(h5a,lh),ratio(a5c,lh),opp,ratio(ho,lh),ratio(aoC,lh)],
         [ratio(aa,la),ratio(hc,la),elo,rank,ppm,ratio(a5a,la),ratio(h5c,la),opp,ratio(ao,la),ratio(hoC,la)])
def solve(mat,v):
 n=len(v); a=[mat[i][:]+[v[i]] for i in range(n)]
 for c in range(n):
  p=max(range(c,n),key=lambda r:abs(a[r][c]))
  if abs(a[p][c])<1e-12: fail('singular IRLS matrix')
  a[c],a[p]=a[p],a[c]; q=a[c][c]
  for j in range(c,n+1): a[c][j]/=q
  for i in range(n):
   if i==c: continue
   q=a[i][c]
   for j in range(c,n+1): a[i][j]-=q*a[c][j]
 return [a[i][n] for i in range(n)]
def fit(rows,xf,side):
 k=0 if side=='home' else 1; X=[xf[r['fixtureId']][k] for r in rows]
 y=[num(r['actual']['homeGoals' if k==0 else 'awayGoals']) for r in rows]
 off=[math.log(max(.05,num(r['baselinePoisson']['lambdaHome' if k==0 else 'lambdaAway'],.05))) for r in rows]
 w=len(X[0]); means=[sum(x[j] for x in X)/len(X) for j in range(w)]
 sd=[math.sqrt(sum((x[j]-means[j])**2 for x in X)/len(X)) or 1 for j in range(w)]
 Z=[[(x[j]-means[j])/sd[j] for j in range(w)] for x in X]; b=[0.]*w; n=len(rows)
 for _ in range(100):
  M=[[0.]*w for _ in range(w)]; rhs=[0.]*w
  for i,z in enumerate(Z):
   eta=max(-4,min(3,off[i]+sum(z[j]*b[j] for j in range(w)))); mu=math.exp(eta); target=eta+(y[i]-mu)/max(mu,1e-8)-off[i]
   for j in range(w):
    rhs[j]+=mu*z[j]*target
    for q in range(w): M[j][q]+=mu*z[j]*z[q]
  for j in range(w): M[j][j]+=2*n*ALPHA
  nb=solve(M,rhs); diff=max(abs(nb[j]-b[j]) for j in range(w)); b=nb
  if diff<1e-9: break
 return {'b':b,'mean':means,'sd':sd,'n':n}
def predict(r,s,m,side):
 k=0 if side=='home' else 1; x=features(r,s)[k]; z=[(x[j]-m['mean'][j])/m['sd'][j] for j in range(len(x))]
 key='lambdaHome' if k==0 else 'lambdaAway'; base=max(.05,num(r['baselinePoisson'][key],.05))
 eta=max(-4,min(3,math.log(base)+sum(z[j]*m['b'][j] for j in range(len(z)))))
 return base*(math.exp(eta)/base)**GAMMA
def pmf(l,k):
 p=math.exp(-l)
 for i in range(1,k+1): p*=l/i
 return p
def score(r,lh,la):
 ph=[pmf(lh,i) for i in range(11)];pa=[pmf(la,i) for i in range(11)];mat=[[ph[i]*pa[j] for j in range(11)] for i in range(11)];tot=sum(map(sum,mat));mat=[[v/tot for v in row] for row in mat]
 aw=dr=hw=ov=bt=0.;rank=[]
 for i in range(11):
  for j in range(11):
   p=mat[i][j];hw+=p if i>j else 0;dr+=p if i==j else 0;aw+=p if i<j else 0;ov+=p if i+j>=3 else 0;bt+=p if i>0 and j>0 else 0;rank.append((p,i,j))
 rank.sort(key=lambda x:(-x[0],-x[1],-x[2])); actual=r['actual']; exact=next((i+1 for i,x in enumerate(rank[:5]) if x[1]==actual['homeGoals'] and x[2]==actual['awayGoals']),6)
 probs=[aw,dr,hw]; idx={'2':0,'X':1,'1':2}[actual['outcome']]; truth=[float(i==idx) for i in range(3)]; yo=float(actual['totalGoals']>=3);yb=float(actual['homeGoals']>0 and actual['awayGoals']>0)
 return {'a1':float(max(range(3),key=lambda i:probs[i])==idx),'b1':sum((probs[i]-truth[i])**2 for i in range(3)),'l1':-math.log(max(1e-12,probs[idx])),'rps':((probs[0]-truth[0])**2+(probs[0]+probs[1]-truth[0]-truth[1])**2)/2,'aO':float((ov>=.5)==bool(yo)),'bO':(ov-yo)**2,'lO':-math.log(max(1e-12,ov if yo else 1-ov)),'aB':float((bt>=.5)==bool(yb)),'bB':(bt-yb)**2,'lB':-math.log(max(1e-12,bt if yb else 1-bt)),'top1':float(exact==1),'top5':float(exact<=5),'mrr':1/exact if exact<=5 else 0,'rank':exact}
KEYS=['a1','b1','l1','rps','aO','bO','lO','aB','bB','lB','top1','top5','mrr']
def report(rows,b,c):
 def summ(ps):
  n=len(ps);m={k:sum(x[k] for x in ps)/n for k in KEYS};r=[sum(x['rank']==i for x in ps) for i in range(1,7)]
  return {'matches':n,'oneXtwo':{'accuracy':m['a1'],'brier':m['b1'],'logLoss':m['l1'],'rps':m['rps']},'over25':{'accuracy':m['aO'],'brier':m['bO'],'logLoss':m['lO']},'btts':{'accuracy':m['aB'],'brier':m['bB'],'logLoss':m['lB']},'exactScore':{'top1Hits':int(sum(x['top1'] for x in ps)),'top1Rate':m['top1'],'top5Hits':int(sum(x['top5'] for x in ps)),'top5Rate':m['top5'],'rankCounts1to5AndOutside':r,'meanReciprocalRank':m['mrr']}}
 deltas=[{k:y[k]-x[k] for k in KEYS} for x,y in zip(b,c)];rng=random.Random(SEED);boots={k:[] for k in KEYS};n=len(rows)
 for _ in range(BOOT):
  sums={k:0. for k in KEYS}
  for _ in range(n):
   d=deltas[rng.randrange(n)]
   for k in KEYS:sums[k]+=d[k]
  for k in KEYS:boots[k].append(sums[k]/n)
 def quant(v,q):
  v=sorted(v);p=(len(v)-1)*q;lo=int(p);hi=min(len(v)-1,lo+1);return v[lo]+(v[hi]-v[lo])*(p-lo)
 return {'baseline':summ(b),'candidate':summ(c),'pairedDeltas':{k:{'candidateMinusBaseline':sum(d[k] for d in deltas)/n,'pairedBootstrap95CI':[quant(boots[k],.025),quant(boots[k],.975)]} for k in KEYS},'bootstrap':{'replicates':BOOT,'seed':SEED,'unit':'paired fixture resampling'}}
def main():
 ds=load('historical-2500-walk-forward-dataset.json'); td=load('historical-2500-tuning.json'); rd=load('historical-2500-reserved-evaluation.json'); fd=load('historical-2500-feature-snapshots.json'); fm=load('historical-2500-feature-snapshot-manifest.json')
 allr=ds['matches'];T=sorted(td['matches'],key=lambda x:(x['matchDate'],x['fixtureId']));R=sorted(rd['matches'],key=lambda x:(x['matchDate'],x['fixtureId']));sl=fd['snapshots'];S={x['fixtureId']:x for x in sl}
 if len(allr)!=2500 or len(T)!=1499 or len(R)!=500 or len(S)!=2500 or len(set(S))!=2500:fail('unexpected cohort sizes or duplicate snapshots')
 if ds['metadata']['sha256']!=HASH or fd['metadata']['canonicalCohortSha256']!=HASH:fail('cohort hash mismatch')
 if set(x['fixtureId'] for x in T)&set(x['fixtureId'] for x in R):fail('tuning/reserved overlap')
 for r in T+R:
  s=S.get(r['fixtureId'])
  if not s or s['eventId']!=r['eventId'] or s['leagueSlug']!=r['leagueSlug']:fail('snapshot identity mismatch '+r['fixtureId'])
  if r['eventId'] in s['priorFixtureIds']:fail('target in own prior history '+r['fixtureId'])
  from datetime import datetime
  k=datetime.fromisoformat(r['matchDate'].replace('Z','+00:00')).timestamp();c=datetime.fromisoformat(s['informationCutoff'].replace('Z','+00:00')).timestamp()
  if abs(k-c-21600)>60:fail('bad six-hour cutoff '+r['fixtureId'])
 def boundary(n):
  while n<len(T) and T[n]['matchDate']==T[n-1]['matchDate']:n+=1
  return n
 bs=[boundary(n) for n in (900,1100,1300)];cvR=[];cvB=[];cvC=[];folds=[]
 for i,end in enumerate(bs):
  stop=bs[i+1] if i+1<len(bs) else len(T);tr=T[:end];va=T[end:stop]
  if not va or tr[-1]['matchDate']>=va[0]['matchDate']:fail('same-kickoff leakage in CV')
  xf={r['fixtureId']:features(r,S[r['fixtureId']]) for r in tr};mh=fit(tr,xf,'home');ma=fit(tr,xf,'away')
  for r in va:
   s=S[r['fixtureId']];bh=max(.05,num(r['baselinePoisson']['lambdaHome'],.05));ba=max(.05,num(r['baselinePoisson']['lambdaAway'],.05))
   cvR.append(r);cvB.append(score(r,bh,ba));cvC.append(score(r,predict(r,s,mh,'home'),predict(r,s,ma,'away')))
  folds.append({'fold':i+1,'trainingCount':len(tr),'validationCount':len(va),'trainingThrough':tr[-1]['matchDate'],'validationFrom':va[0]['matchDate'],'validationThrough':va[-1]['matchDate'],'sameKickoffNeverSplit':True})
 cv=report(cvR,cvB,cvC)
 xf={r['fixtureId']:features(r,S[r['fixtureId']]) for r in T};mh=fit(T,xf,'home');ma=fit(T,xf,'away');rb=[];rc=[]
 for r in R:
  s=S[r['fixtureId']];rb.append(score(r,max(.05,num(r['baselinePoisson']['lambdaHome'],.05)),max(.05,num(r['baselinePoisson']['lambdaAway'],.05))));rc.append(score(r,predict(r,s,mh,'home'),predict(r,s,ma,'away')))
 rr=report(R,rb,rc);cl=sum(x['leagueSlug']=='uefa.champions' for x in R)
 out={'status':'SIMOU_HYBRID_V1_RESERVED_EVALUATION_COMPLETE','researchOnly':True,'productionChanged':False,'cohort':{'matches':2500,'canonicalSha256':HASH,'tuningMatches':len(T),'reservedEvaluationMatches':len(R),'selectionSetScored':False,'selectionSetNote':'Earlier prototype used the selection split; this challenger does not reuse it.'},'featureSnapshot':{'source':fd['metadata']['source'],'priorCompletionBufferHours':fd['metadata']['priorCompletionBufferHours'],'zeroJoinFailures':fm['zeroJoinFailures'],'zeroCutoffViolations':fm['zeroCutoffViolations'],'championsLeagueTargetCount':sum(x['leagueSlug']=='uefa.champions' for x in sl),'championsLeagueSeasonMetadataAvailable':sum(x['leagueSlug']=='uefa.champions' and x['seasonMetadataAvailable'] for x in sl)},'frozenCandidate':{'name':'Directional competition-context Poisson residual GLM','alpha':ALPHA,'lambdaBlendGamma':GAMMA,'homeFeatures':H_NAMES,'awayFeatures':A_NAMES,'optimizer':'penalized Poisson IRLS; training-only standardization','baselineAnchor':'immutable production lambda offset with conservative log-rate blend','markets':'all derived from the same normalized independent-Poisson score grid 0..10','homeAdvantage':'retained in baseline lambdas; venue splits are separate features'},'innerWalkForward':{'folds':folds,'matchesScored':len(cvR),'metrics':cv},'reservedEvaluation':{'matches':len(R),'dateFrom':R[0]['matchDate'],'dateTo':R[-1]['matchDate'],'championsLeagueMatches':cl,'metrics':rr,'oneTimeEvaluation':True,'caveat':'Production Poisson was already scored on the full historical cohort. This is not a pristine never-seen holdout; prospective fixtures are required for promotion.'},'fittedCoefficients':{'home':mh['b'],'away':ma['b'],'trainingCount':len(T)}}
 (A/'simou-hybrid-v1-report.json').write_text(json.dumps(out,indent=2,allow_nan=False)+'\n');print('[SIMOU_HYBRID_V1_COMPLETE] '+json.dumps({'cvMatches':len(cvR),'reservedMatches':len(R),'championsLeagueReserved':cl}))
if __name__=='__main__':main()
