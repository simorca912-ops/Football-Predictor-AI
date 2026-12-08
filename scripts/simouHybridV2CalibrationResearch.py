#!/usr/bin/env python3
"""Tuning-only nested calibration experiment. Never opens selection or reserved labels."""
import json, math
from pathlib import Path
from simouHybridV1WalkForward import load, features, fit, predict, num, pmf, ALPHA, GAMMA
A=Path('artifacts')
def fail(s): raise RuntimeError('[SIMOU_HYBRID_V2_ABORT] '+s)
def score_temp(row,lh,la,temp):
 ph=[pmf(lh,i) for i in range(11)];pa=[pmf(la,i) for i in range(11)]
 mat=[[ph[i]*pa[j] for j in range(11)] for i in range(11)];mass=sum(map(sum,mat))
 mat=[[max(0,v/mass)**(1/temp) for v in rowv] for rowv in mat]
 z=sum(map(sum,mat));mat=[[v/z for v in rowv] for rowv in mat]
 away=draw=home=over=btts=0.0;rank=[]
 for h in range(11):
  for a in range(11):
   p=mat[h][a];home+=p if h>a else 0;draw+=p if h==a else 0;away+=p if h<a else 0
   over+=p if h+a>=3 else 0;btts+=p if h>0 and a>0 else 0;rank.append((p,h,a))
 rank.sort(key=lambda x:(-x[0],-x[1],-x[2]));actual=row['actual']
 exact=next((i+1 for i,x in enumerate(rank[:5]) if x[1]==actual['homeGoals'] and x[2]==actual['awayGoals']),6)
 idx={'2':0,'X':1,'1':2}[actual['outcome']];probs=[away,draw,home];truth=[float(i==idx) for i in range(3)]
 yo=float(actual['totalGoals']>=3);yb=float(actual['homeGoals']>0 and actual['awayGoals']>0)
 exactp=mat[actual['homeGoals']][actual['awayGoals']] if actual['homeGoals']<11 and actual['awayGoals']<11 else 1e-12
 return {'acc1':float(max(range(3),key=lambda i:probs[i])==idx),'b1':sum((probs[i]-truth[i])**2 for i in range(3)),'ll1':-math.log(max(1e-12,probs[idx])),'rps':((probs[0]-truth[0])**2+(probs[0]+probs[1]-truth[0]-truth[1])**2)/2,'accO':float((over>=.5)==bool(yo)),'bO':(over-yo)**2,'llO':-math.log(max(1e-12,over if yo else 1-over)),'accB':float((btts>=.5)==bool(yb)),'bB':(btts-yb)**2,'llB':-math.log(max(1e-12,btts if yb else 1-btts)),'top1':float(exact==1),'top5':float(exact<=5),'mrr':1/exact if exact<=5 else 0,'llExact':-math.log(max(1e-12,exactp))}
def boundary(rows,n):
 while n<len(rows) and rows[n]['matchDate']==rows[n-1]['matchDate']: n+=1
 return n
def fit_temperature(rows,lams):
 best=(float('inf'),1.0)
 for t in [round(.80+i*.05,2) for i in range(15)]:
  loss=0.0
  for row,(lh,la) in zip(rows,lams):
   m=score_temp(row,lh,la,t);loss+=m['ll1']+m['llO']+m['llB']+.5*m['llExact']
  if loss<best[0]:best=(loss,t)
 return best[1]
def metrics(rows,ps):
 n=len(rows);keys=['acc1','b1','ll1','rps','accO','bO','llO','accB','bB','llB','top1','top5','mrr','llExact']
 return {'matches':n,**{k:sum(x[k] for x in ps)/n for k in keys}}
def main():
 tuning=sorted(load('historical-2500-tuning.json')['matches'],key=lambda x:(x['matchDate'],x['fixtureId']))
 fd=load('historical-2500-feature-snapshots.json');fm=load('historical-2500-feature-snapshot-manifest.json');snaps={x['fixtureId']:x for x in fd['snapshots']}
 if len(tuning)!=1499 or len(snaps)!=2500 or fm.get('zeroJoinFailures') is not True or fm.get('zeroCutoffViolations') is not True:fail('tuning/snapshot input validation failed')
 folds=[boundary(tuning,n) for n in (900,1100,1300)]
 baseline_all=[];raw_all=[];cal_all=[];rows_all=[];fold_reports=[]
 for i,end in enumerate(folds):
  stop=folds[i+1] if i+1<len(folds) else len(tuning);train=tuning[:end];valid=tuning[end:stop]
  inner=boundary(train,int(len(train)*.8));inner_train=train[:inner];calibration=train[inner:]
  if not calibration or inner_train[-1]['matchDate']>=calibration[0]['matchDate']:fail('inner calibration chronology failure')
  x={r['fixtureId']:features(r,snaps[r['fixtureId']]) for r in inner_train}
  ih=fit(inner_train,x,'home');ia=fit(inner_train,x,'away');cal_lams=[]
  for r in calibration:
   s=snaps[r['fixtureId']];cal_lams.append((predict(r,s,ih,'home'),predict(r,s,ia,'away')))
  temperature=fit_temperature(calibration,cal_lams)
  x={r['fixtureId']:features(r,snaps[r['fixtureId']]) for r in train}
  mh=fit(train,x,'home');ma=fit(train,x,'away')
  bfold=[];rfold=[];cfold=[]
  for r in valid:
   s=snaps[r['fixtureId']];bh=max(.05,num(r['baselinePoisson']['lambdaHome'],.05));ba=max(.05,num(r['baselinePoisson']['lambdaAway'],.05))
   ch=predict(r,s,mh,'home');ca=predict(r,s,ma,'away')
   bfold.append(score_temp(r,bh,ba,1.0));rfold.append(score_temp(r,ch,ca,1.0));cfold.append(score_temp(r,ch,ca,temperature))
  rows_all.extend(valid);baseline_all.extend(bfold);raw_all.extend(rfold);cal_all.extend(cfold)
  fold_reports.append({'fold':i+1,'trainingCount':len(train),'innerFitCount':len(inner_train),'calibrationCount':len(calibration),'validationCount':len(valid),'calibrationTemperature':temperature,'trainingThrough':train[-1]['matchDate'],'innerFitThrough':inner_train[-1]['matchDate'],'calibrationFrom':calibration[0]['matchDate'],'calibrationThrough':calibration[-1]['matchDate'],'validationFrom':valid[0]['matchDate'],'validationThrough':valid[-1]['matchDate'],'sameKickoffNeverSplit':True})
 out={'status':'SIMOU_HYBRID_V2_TUNING_ONLY_COMPLETE','researchOnly':True,'productionChanged':False,'selectionRead':False,'reservedEvaluationRead':False,'cohort':{'tuningMatches':len(tuning),'innerValidationMatches':len(rows_all),'canonicalSha256':fd['metadata']['canonicalCohortSha256']},'frozenArchitectureCandidate':{'name':'Hybrid V1 plus nested joint-score temperature calibration','alpha':ALPHA,'lambdaBlendGamma':GAMMA,'temperatureObjective':'1X2 Log Loss + Over 2.5 Log Loss + BTTS Log Loss + 0.5 x Exact Score Log Loss','temperatureGrid':[0.8,1.5,0.05],'calibration':'fit on a chronological 20% tail of each outer training window; model trained only on preceding 80%','sameKickoffGroupsKeptTogether':True},'folds':fold_reports,'metrics':{'baseline':metrics(rows_all,baseline_all),'hybridV1Raw':metrics(rows_all,raw_all),'hybridV2Calibrated':metrics(rows_all,cal_all)}}
 (A/'simou-hybrid-v2-tuning-report.json').write_text(json.dumps(out,indent=2,allow_nan=False)+'\n');print('[SIMOU_HYBRID_V2_TUNING_COMPLETE] '+json.dumps({'matches':len(rows_all),'temperatures':[x['calibrationTemperature'] for x in fold_reports]}))
if __name__=='__main__':main()
