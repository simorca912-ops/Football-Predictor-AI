import test from 'node:test';
import assert from 'node:assert/strict';
import { assertStrictlyPrior, binaryForecastMetrics, calibrationBins, chronologicalPartitions, holmAdjust, pairedBootstrapDifference, threeWayForecastMetrics } from '../src/shared/forecastEvaluation.ts';

test('binary metrics calculate Log Loss, Brier and accuracy',()=>{
 const m=binaryForecastMetrics([{probability:.8,actual:1},{probability:.2,actual:0}]);
 assert.equal(m.n,2); assert.ok(Math.abs(m.brier-.04)<1e-12); assert.equal(m.accuracy,1);
});
test('1X2 metrics include Log Loss, Brier, RPS and accuracy',()=>{
 const m=threeWayForecastMetrics([{probabilities:[.7,.2,.1],actual:0},{probabilities:[.1,.2,.7],actual:2}]);
 assert.equal(m.accuracy,1); assert.ok(m.rps>=0 && m.rps<=1);
});
test('chronological split keeps whole dates together and holdout last',()=>{
 const rows=Array.from({length:20},(_,i)=>({date:new Date(Date.UTC(2026,0,1+Math.floor(i/2))).toISOString(),value:i}));
 const p=chronologicalPartitions(rows,.6,.2);
 assert.ok(p.tuning.length && p.calibration.length && p.holdout.length);
 assert.ok(p.cutoffs.holdoutStart>p.cutoffs.calibrationEnd);
});
test('strict prior guard rejects same-day/future leakage',()=>{
 assert.doesNotThrow(()=>assertStrictlyPrior('2026-01-03T12:00:00Z',['2026-01-01T12:00:00Z']));
 assert.throws(()=>assertStrictlyPrior('2026-01-03T12:00:00Z',['2026-01-03T09:00:00Z']),/Data leakage/);
});
test('calibration bins report predicted and observed rates',()=>{
 const bins=calibrationBins([{probability:.1,actual:0},{probability:.9,actual:1}],2);
 assert.equal(bins[0].n,1); assert.equal(bins[1].observedRate,1);
});
test('paired bootstrap is paired, deterministic and returns a CI',()=>{
 const a=Array(40).fill(2),b=Array(40).fill(1);
 const x=pairedBootstrapDifference(a,b,{replicates:1000,seed:7});
 assert.equal(x.observedMeanImprovement,1); assert.ok(x.confidence95[0]>0);
 assert.deepEqual(x,pairedBootstrapDifference(a,b,{replicates:1000,seed:7}));
});
test('Holm adjustment is monotone in sorted p-value order',()=>{
 const x=holmAdjust([.01,.04,.03]); assert.deepEqual(x,[.03,.06,.06]);
});
