import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBetaCalibrator, fitBetaCalibrator } from '../src/shared/auditBetaCalibration.ts';

test('beta calibration remains bounded and monotone',()=>{
 const samples=Array.from({length:120},(_,i)=>({probability:.05+.9*i/119,outcome:(i>75?1:0) as 0|1}));
 const model=fitBetaCalibrator(samples);
 assert.ok(model);
 const calibrated=samples.map(s=>applyBetaCalibrator(s.probability,model!));
 assert.ok(calibrated.every(p=>p>0&&p<1));
 for(let i=1;i<calibrated.length;i++)assert.ok(calibrated[i]>=calibrated[i-1]);
});
test('beta calibration rejects insufficient or one-class samples',()=>{
 assert.equal(fitBetaCalibrator(Array.from({length:20},(_,i)=>({probability:i/20,outcome:(i%2) as 0|1}))),null);
 assert.equal(fitBetaCalibrator(Array.from({length:80},(_,i)=>({probability:i/80,outcome:1 as const}))),null);
});
test('beta calibration fits a finite parameter set',()=>{
 const samples=Array.from({length:180},(_,i)=>({probability:.1+.8*i/179,outcome:(i%4===0?1:0) as 0|1}));
 const model=fitBetaCalibrator(samples,.1);
 assert.ok(model&&[model.a,model.b,model.c].every(Number.isFinite));
});
