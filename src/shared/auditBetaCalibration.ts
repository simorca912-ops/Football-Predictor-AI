export type BetaCalibrationPoint = { probability: number; outcome: 0 | 1 };
export type BetaCalibrator = { a: number; b: number; c: number; sampleSize: number };
const EPS = 1e-6;
const clamp = (p: number) => Math.max(EPS, Math.min(1-EPS,p));
const sigmoid = (z: number) => 1/(1+Math.exp(-Math.max(-25,Math.min(25,z))));

/** Monotone beta calibration with coefficients constrained positive and regularized toward identity. */
export function fitBetaCalibrator(points: BetaCalibrationPoint[], regularization=0.05): BetaCalibrator | null {
 const valid=points.filter(x=>Number.isFinite(x.probability)&&x.probability>=0&&x.probability<=1&&(x.outcome===0||x.outcome===1));
 if(valid.length<40||new Set(valid.map(x=>x.outcome)).size<2)return null;
 let a=1,b=1,c=0;
 const features=valid.map(x=>({x:Math.log(clamp(x.probability)),y:-Math.log(1-clamp(x.probability)),outcome:x.outcome}));
 for(let iteration=0;iteration<5000;iteration++){
  let ga=regularization*(a-1),gb=regularization*(b-1),gc=regularization*c;
  for(const f of features){const error=sigmoid(a*f.x+b*f.y+c)-f.outcome;ga+=error*f.x/valid.length;gb+=error*f.y/valid.length;gc+=error/valid.length;}
  const rate=0.02;
  a=Math.max(.05,Math.min(5,a-rate*ga));
  b=Math.max(.05,Math.min(5,b-rate*gb));
  c=Math.max(-3,Math.min(3,c-rate*gc));
 }
 if(![a,b,c].every(Number.isFinite))return null;
 return {a,b,c,sampleSize:valid.length};
}
export function applyBetaCalibrator(probability:number,model:BetaCalibrator):number{
 const p=clamp(probability),z=model.a*Math.log(p)-model.b*Math.log(1-p)+model.c;
 return Math.max(EPS,Math.min(1-EPS,sigmoid(z)));
}
