#!/usr/bin/env python3
"""Tuning-only Hybrid V3: V1 residual lambdas + frozen Dixon-Coles rho + nested temperature."""
import json, math
from pathlib import Path
from simouHybridV1WalkForward import load, features, fit, predict, num, pmf, ALPHA, GAMMA
A=Path('artifacts'); RHO=-0.035

def fail(s): raise RuntimeError('[SIMOU_HYBRID_V3_ABORT] '+s)
def dc_matrix(lh,la,rho):
 ph=[pmf(lh,i) for i in range(11)];pa=[pmf(la,i) for i in range(11)]
 m=[[ph[i]*pa[j] for j in range(11)] for i in range(11)]
 m[0][0]*=1-lh*la*rho;m[0][1]*=1+lh*rho;m[1][0]*=1+la*rho;m[1][1]*=1-rho
 if min(min(row) for row in m)<-1e-12:fail('negative Dixon-Coles score probability')
 m=[[max(0,x) for x in row] for row in m];z=sum(map(sum,m))
 return [[x/z for x in row] for row in m]
def score(row,lh,la,rho,temp):
 m=dc_matrix(lh,la,rho)
 if temp!=1:
  m=[[x**(1/temp) for x in rowv] for rowv in m];z=sum(map(sum,m));m=[[x/z for x in rowv] for rowv in m]
 aw=dr=hw=ov=bt=0.;rank=[]
 for h in range(11):
  for a in range(11):
   p=m[h][a];hw+=p if h>a else 0;dr+=p if h==a else 0;aw+=p if h<a else 0;ov+=p if h+a>=3 else 0;bt+=p if h>0 and a>0 else 0;rank.append((p,h,a))
 rank.sort(key=lambda x:(-x[0],-x[1],-x[2]));act=row['actual'];ex=next((i+1 for i,x in enumerate(rank[:5]) if x[1]==act['homeGoals'] and x[2]==act['awayGoals']),6)
 idx={'2':0,'X':1,'1':2}[act['outcome']];p=[aw,dr,hw];y=[float(i==idx) for i in range(3)];yo=float(act['totalGoals']>=3);yb=float(act['homeGoals']>0 and act['awayGoals']>0)
 ep=m[act['homeGoals']][act['awayGoals']] if act['homeGoals']<11 and act['awayGoals']<11 else 1e-12
 return {'acc1':float(max(range(3),key=lambda i:p[i])==idx),'b1':sum((p[i]-y[i])**2 for i in range(3)),'ll1':-math.log(max(1e-12,p[idx])),'rps':((p[0]-y[0])**2+(p[0]+p[1]-y[0]-y[1])**2)/2,'accO':float((ov>=.5)==bool(yo)),'bO':(ov-yo)**2,'llO':-math.log(max(1e-12,ov if yo else 1-ov)),'accB':float((bt>=.5)==bool(yb)),'bB':(bt-yb)**2,'llB':-math.log(max(1e-12,bt if yb else 1-bt)),'top1':float(ex==1),'top5':float(ex<=5),'mrr':1/ex if ex<=5 else 0,'llExact':-math.log(max(1e-12,ep))}
def boundary(rows,n):
 while n<len(rows) and rows[n]['matchDate']==rows[n-1]['matchDate']:n+=1
 return n
def fit_temp(rows,lams,rho):
 best=(float('inf'),1.)
 for t in [round(.8+i*.05,2) for i in range(15)]:
  loss=0.
  for r,(lh,la) in zip(rows,lams):
   m=score(r,lh,la,rho,t);loss+=m['ll1']+m['llO']+m['llB']+.5*m['llExact']
  if loss<best[0]:best=(loss,t)
 return best[1]
def metrics(rows,ps):
 n=len(rows);keys=['acc1','b1','ll1','rps','accO','bO','llO','accB','bB','llB','top1','top5','mrr','llExact']
 return {'matches':n,**{k:sum(x[k] for x in ps)/n for k in keys}}
def main():
 tuning=sorted(load('historical-2500-tuning.json')['matches'],key=lambda x:(x['matchDate'],x['fixtureId']))
 fd=load('historical-2500-feature-snapshots.json');fm=load('historical-2500-feature-snapshot-manifest.json');snaps={x['fixtureId']:x for x in fd['snapshots']}
 if len(tuning)!=1499 or len(snaps)!=2500 or fm.get('zeroJoinFailures') is not True or fm.get('zeroCutoffViolations') is not True:fail('tuning/snapshot validation failed')
 folds=[boundary(tuning,n) for n in (900,1100,1300)];allrows=[];sets={k:[] for k in ['baseline','hybridV1Raw','hybridV2Temp','hybridV3DixonColes']};details=[]
 for i,end in enumerate(folds):
  stop=folds[i+1] if i+1<len(folds) else len(tuning);train=tuning[:end];valid=tuning[end:stop]
  inner=boundary(train,int(len(train)*.8));itr=train[:inner];cal=train[inner:]
  if not cal or itr[-1]['matchDate']>=cal[0]['matchDate']:fail('inner calibration chronology violation')
  xi={r['fixtureId']:features(r,snaps[r['fixtureId']]) for r in itr};ih=fit(itr,xi,'home');ia=fit(itr,xi,'away');cal_lams=[]
  for r in cal:
   s=snaps[r['fixtureId']];cal_lams.append((predict(r,s,ih,'home'),predict(r,s,ia,'away')))
  t2=fit_temp(cal,cal_lams,0.0);t3=fit_temp(cal,cal_lams,RHO)
  xt={r['fixtureId']:features(r,snaps[r['fixtureId']]) for r in train};mh=fit(train,xt,'home');ma=fit(train,xt,'away')
  for r in valid:
   s=snaps[r['fixtureId']];bh=max(.05,num(r['baselinePoisson']['lambdaHome'],.05));ba=max(.05,num(r['baselinePoisson']['lambdaAway'],.05));ch=predict(r,s,mh,'home');ca=predict(r,s,ma,'away')
   allrows.append(r);sets['baseline'].append(score(r,bh,ba,0,1));sets['hybridV1Raw'].append(score(r,ch,ca,0,1));sets['hybridV2Temp'].append(score(r,ch,ca,0,t2));sets['hybridV3DixonColes'].append(score(r,ch,ca,RHO,t3))
  details.append({'fold':i+1,'trainingCount':len(train),'innerFitCount':len(itr),'calibrationCount':len(cal),'validationCount':len(valid),'temperatureRho0':t2,'temperatureRhoMinus0035':t3,'rho':RHO,'innerFitThrough':itr[-1]['matchDate'],'calibrationFrom':cal[0]['matchDate'],'calibrationThrough':cal[-1]['matchDate'],'validationFrom':valid[0]['matchDate'],'validationThrough':valid[-1]['matchDate'],'sameKickoffNeverSplit':True})
 out={'status':'SIMOU_HYBRID_V3_TUNING_ONLY_COMPLETE','researchOnly':True,'productionChanged':False,'selectionRead':False,'reservedEvaluationRead':False,'cohort':{'tuningMatches':len(tuning),'innerValidationMatches':len(allrows),'canonicalFixtureIdsSha256':fd['metadata']['canonicalCohortSha256']},'candidate':{'name':'Directional Poisson residual GLM + Dixon-Coles low-score dependence + nested joint temperature','alpha':ALPHA,'lambdaBlendGamma':GAMMA,'dixonColesRho':RHO,'rhoSelectionNote':'rho=-0.035 chosen on tuning-only grid to prioritize exact Top 1 and MRR; prospective validation required','temperatureObjective':'1X2 LL + Over 2.5 LL + BTTS LL + 0.5 x Exact Score LL','temperatureGrid':[.8,1.5,.05],'calibration':'chronological 20% tail of each outer training window; preceding 80% only for model fit','scoreGrid':'0..10 goals'},'folds':details,'metrics':{k:metrics(allrows,v) for k,v in sets.items()}}
 (A/'simou-hybrid-v3-tuning-report.json').write_text(json.dumps(out,indent=2,allow_nan=False)+'\n');print('[SIMOU_HYBRID_V3_TUNING_COMPLETE] '+json.dumps({'matches':len(allrows),'rho':RHO,'temperatures':[x['temperatureRhoMinus0035'] for x in details]}))
if __name__=='__main__':main()
