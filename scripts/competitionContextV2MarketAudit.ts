import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Prediction={fixtureId:string;matchDate:string;kickoffUtc:string;fold:number;lambdaHome:number;lambdaAway:number;baselineLambdaHome:number;baselineLambdaAway:number;actualHomeGoals:number;actualAwayGoals:number};
type Market='result1x2'|'over25'|'btts';
type Pair={ll:number;brier:number;accuracy:number};
const INPUT='artifacts/competition-context-v2-oof-report.json';
const OUTPUT='artifacts/competition-context-v2-market-oof-report.json';
function fail(s:string):never{throw new Error('[CONTEXT_V2_MARKET_ABORT] '+s)}
function pmf(l:number,g:number){if(!(l>0)||g<0||!Number.isInteger(g))return 0;let p=Math.exp(-l);for(let i=1;i<=g;i++)p*=l/i;return p;}
function matrix(lh:number,la:number){
 const p:number[][]=Array.from({length:11},()=>Array(11).fill(0));let z=0;
 for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){p[h][a]=pmf(lh,h)*pmf(la,a);z+=p[h][a];}
 if(!(z>0)||!Number.isFinite(z))fail('invalid Poisson matrix');
 for(let h=0;h<=10;h++)for(let a=0;a<=10;a++)p[h][a]/=z;
 return p;
}
function vector(p:number[][],market:Market){
 if(market==='result1x2'){let h=0,d=0,a=0;for(let x=0;x<=10;x++)for(let y=0;y<=10;y++){if(x>y)h+=p[x][y];else if(x===y)d+=p[x][y];else a+=p[x][y];}return[h,d,a];}
 let yes=0;for(let h=0;h<=10;h++)for(let a=0;a<=10;a++)if(market==='over25'?h+a>2:h>0&&a>0)yes+=p[h][a];
 return[1-yes,yes];
}
function target(x:Prediction,m:Market){if(m==='result1x2')return x.actualHomeGoals>x.actualAwayGoals?0:x.actualHomeGoals===x.actualAwayGoals?1:2;return (m==='over25'?x.actualHomeGoals+x.actualAwayGoals>2:x.actualHomeGoals>0&&x.actualAwayGoals>0)?1:0;}
function score(rows:Prediction[],market:Market){
 let c=0,bc=0,ll=0,bll=0,br=0,bbr=0;const pairs:Pair[]=[];
 for(const x of rows){const p=vector(matrix(x.lambdaHome,x.lambdaAway),market),b=vector(matrix(x.baselineLambdaHome,x.baselineLambdaAway),market),y=target(x,market);
  const l=-Math.log(Math.max(1e-15,p[y])),bl=-Math.log(Math.max(1e-15,b[y]));let bs=0,bbs=0;
  for(let i=0;i<p.length;i++){const t=Number(i===y);bs+=(p[i]-t)**2;bbs+=(b[i]-t)**2;}
  const hit=Number(p.indexOf(Math.max(...p))===y),baseHit=Number(b.indexOf(Math.max(...b))===y);
  c+=hit;bc+=baseHit;ll+=l;bll+=bl;br+=bs;bbr+=bbs;pairs.push({ll:l-bl,brier:bs-bbs,accuracy:hit-baseHit});
 }
 const n=rows.length;return {matches:n,correct:c,baselineCorrect:bc,accuracy:c/n,baselineAccuracy:bc/n,meanLogLoss:ll/n,baselineMeanLogLoss:bll/n,deltaLogLoss:(ll-bll)/n,meanBrier:br/n,baselineMeanBrier:bbr/n,deltaBrier:(br-bbr)/n,deltaAccuracy:(c-bc)/n,pairs};
}
function bootstrap(pairs:Pair[],seed:number){let s=seed>>>0;const rand=()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};const ll:number[]=[],br:number[]=[],acc:number[]=[];for(let b=0;b<1200;b++){let l=0,r=0,a=0;for(let i=0;i<pairs.length;i++){const p=pairs[Math.floor(rand()*pairs.length)];l+=p.ll;r+=p.brier;a+=p.accuracy;}ll.push(l/pairs.length);br.push(r/pairs.length);acc.push(a/pairs.length);}const ci=(x:number[])=>{x.sort((a,b)=>a-b);return[+x[Math.floor(.025*x.length)].toFixed(6),+x[Math.floor(.975*x.length)].toFixed(6)];};return{logLossDelta95CI:ci(ll),brierDelta95CI:ci(br),accuracyDelta95CI:ci(acc)};}
async function main(){
 const report=JSON.parse(await readFile(INPUT,'utf8'));const rows=report.oofPredictions as Prediction[];
 if(report.status!=='COMPETITION_CONTEXT_V2_OOF_COMPLETE'||rows.length!==479)fail('expected exactly 479 V2 OOF predictions');
 const ids=new Set(rows.map(x=>x.fixtureId));if(ids.size!==479)fail('duplicate OOF fixture IDs');
 const markets:Market[]=['result1x2','over25','btts'];const results:any={};
 for(let i=0;i<markets.length;i++){const m=markets[i],s=score(rows,m);results[m]={...s,bootstrap:bootstrap(s.pairs,20261208+i)};delete results[m].pairs;}
 const out={status:'COMPETITION_CONTEXT_V2_MARKET_OOF_COMPLETE',source:INPUT,scoredMatches:rows.length,method:'Unretuned V2 model lambdas from the original nested chronological OOF runner; markets scored on exactly the same 479 fixtures against their original Poisson lambdas. No market-specific parameter selection; score matrices are normalized truncated 0..10 Poisson.',markets:results,guardrails:{productionChanged:false,merged:false,validationUsed:false,holdoutOpened:false,same479Fixtures:true,parametersNotRetunedOnMarketOutcomes:true}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(out,null,2)+'\\n');console.log('[CONTEXT_V2_MARKET_REPORT]',JSON.stringify(out,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
