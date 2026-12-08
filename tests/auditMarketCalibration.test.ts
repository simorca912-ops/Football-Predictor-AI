import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBinaryTemperature, applyThreeWayTemperature, fitBinaryTemperature, fitThreeWayTemperature } from '../src/shared/auditMarketCalibration.ts';

test('binary temperature preserves probability ordering and bounds',()=>{
 const low=applyBinaryTemperature(.2,1.25),high=applyBinaryTemperature(.8,1.25);
 assert.ok(low>.2&&low<.5);
 assert.ok(high<.8&&high>low);
});
test('binary temperature is fitted on supplied tuning outcomes',()=>{
 const points=Array.from({length:200},(_,i)=>({probability:.1+.8*i/199,outcome:(i%10<7?1:0) as 0|1}));
 const t=fitBinaryTemperature(points);
 assert.ok(t>=.6&&t<=1.6);
 assert.ok(Number.isFinite(t));
});
test('three-way temperature keeps a normalized probability simplex',()=>{
 const p=applyThreeWayTemperature([.55,.25,.2],1.3);
 assert.ok(p.every(x=>x>0&&x<1));
 assert.ok(Math.abs(p.reduce((a,b)=>a+b,0)-1)<1e-12);
 assert.ok(p[0]>p[1]&&p[1]>p[2]);
});
test('three-way temperature fitting returns a valid positive parameter',()=>{
 const points=Array.from({length:90},(_,i)=>({probabilities:[.6,.25,.15] as [number,number,number],outcome:(i%3) as 0|1|2}));
 const t=fitThreeWayTemperature(points);
 assert.ok(t>=.6&&t<=1.6);
});
test('temperature helpers reject invalid parameters and samples',()=>{
 assert.throws(()=>applyBinaryTemperature(.5,0));
 assert.throws(()=>fitBinaryTemperature([{probability:2,outcome:1}]));
 assert.throws(()=>fitThreeWayTemperature([{probabilities:[.5,.3,.3],outcome:4} as never]));
});
