#!/usr/bin/env python3
"""Freeze Hybrid V3 parameters using tuning data only; never read selection/reserved labels."""
import hashlib, json
from pathlib import Path
from simouHybridV1WalkForward import load, features, fit, predict, ALPHA, GAMMA
from simouHybridV3DixonColesResearch import fit_temp, RHO, boundary

A=Path('artifacts')
def fail(s): raise RuntimeError('[SIMOU_HYBRID_V3_FREEZE_ABORT] '+s)
def main():
    rows=sorted(load('historical-2500-tuning.json')['matches'],key=lambda x:(x['matchDate'],x['fixtureId']))
    fd=load('historical-2500-feature-snapshots.json')
    fm=load('historical-2500-feature-snapshot-manifest.json')
    snaps={x['fixtureId']:x for x in fd['snapshots']}
    if len(rows)!=1499 or len(snaps)!=2500: fail('unexpected tuning or feature cohort size')
    if fm.get('zeroJoinFailures') is not True or fm.get('zeroCutoffViolations') is not True: fail('feature integrity checks failed')
    cut=boundary(rows,int(len(rows)*.8))
    train,cal=rows[:cut],rows[cut:]
    if not train or not cal or train[-1]['matchDate']>=cal[0]['matchDate']: fail('calibration chronology invalid')
    xf={r['fixtureId']:features(r,snaps[r['fixtureId']]) for r in train}
    mh=fit(train,xf,'home'); ma=fit(train,xf,'away')
    cal_lams=[]
    for r in cal:
        s=snaps[r['fixtureId']]
        cal_lams.append((predict(r,s,mh,'home'),predict(r,s,ma,'away')))
    temp=fit_temp(cal,cal_lams,RHO)
    # Refit coefficients on all tuning rows only after temperature is selected.
    xall={r['fixtureId']:features(r,snaps[r['fixtureId']]) for r in rows}
    fh=fit(rows,xall,'home'); fa=fit(rows,xall,'away')
    ids=[r['fixtureId'] for r in rows]
    package={
      'schemaVersion':1,'modelId':'simou-hybrid-v3-frozen-2026-12-08',
      'status':'FROZEN_FOR_PROSPECTIVE_TEST_ONLY','productionChanged':False,
      'training':{'count':len(rows),'fixtureIdsSha256':hashlib.sha256(json.dumps(ids,separators=(',',':'),ensure_ascii=False).encode()).hexdigest(),'from':rows[0]['matchDate'],'through':rows[-1]['matchDate'],'cohortSha256':fd['metadata']['canonicalCohortSha256']},
      'calibration':{'method':'chronological final 20% of tuning partition','fitCount':len(train),'calibrationCount':len(cal),'fitThrough':train[-1]['matchDate'],'calibrationFrom':cal[0]['matchDate'],'calibrationThrough':cal[-1]['matchDate'],'temperature':temp,'temperatureGrid':{'min':0.8,'max':1.5,'step':0.05},'objective':'1X2 LL + Over 2.5 LL + BTTS LL + 0.5 x Exact Score LL'},
      'engine':{'type':'directional_poisson_residual_glm_dixon_coles','alpha':ALPHA,'lambdaBlendGamma':GAMMA,'dixonColesRho':RHO,'home':fh,'away':fa,'scoreGridMaxGoals':10,'homeAdvantage':'preserved in original production baseline lambda offsets'},
      'guardrails':{'noSelectionRead':True,'noReservedEvaluationRead':True,'noTargetResultFeatures':True,'prospectivePredictionsMustBeAtLeastHoursBeforeKickoff':6,'immutablePerFixturePrediction':True}
    }
    (A/'simou-hybrid-v3-frozen-model.json').write_text(json.dumps(package,indent=2,allow_nan=False)+'\n')
    print('[SIMOU_HYBRID_V3_FROZEN] '+json.dumps({'training':len(rows),'fit':len(train),'calibration':len(cal),'temperature':temp,'rho':RHO,'through':rows[-1]['matchDate']}))
if __name__=='__main__': main()
