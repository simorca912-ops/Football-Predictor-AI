import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Json = Record<string, any>;
type FeatureRow = { fixtureId: string; kickoff: string; lambda: number; goals: number; features: Array<number | null> };

const ROOT = process.env.TACTICAL_DATA_ROOT || 'artifacts';
const TUNING = ROOT + '/walk-forward/historical-2500-tuning.json';
const SNAPSHOTS = ROOT + '/snapshots/historical-2500-feature-snapshots.json';
const HISTORY = ROOT + '/tactical-history-1000.json';
const OUTPUT = ROOT + '/tactical-b-frozen-model.json';
const ALPHA = 0.0003;
const GAMMA = 0.3;
const MAX_LOG_RESIDUAL = 0.5;

const attackNames = ['possessionPct', 'totalShots', 'shotsOnTarget', 'passPct', 'wonCorners'];
const defenseNames = ['opponentPossessionPct', 'opponentTotalShots', 'opponentShotsOnTarget', 'effectiveTackles', 'interceptions', 'effectiveClearance'];
const featureNames = [
  ...attackNames.map((name) => 'attack_' + name),
  ...defenseNames.map((name) => 'defense_' + name),
];

function abort(message: string): never { throw new Error('[TACTICAL_B_FREEZE_ABORT] ' + message); }
async function readJson(path: string): Promise<any> { return JSON.parse(await readFile(path, 'utf8')); }
function sha256(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(String(value).replace('%', '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}
function statValue(stats: Array<{name:string;displayValue:string|null}> | undefined, name: string): number | null {
  const raw = num(stats?.find((item) => item.name === name)?.displayValue);
  if (raw === null) return null;
  if (name === 'passPct' && raw <= 1.2) return raw * 100;
  return raw;
}
function average(values: Array<number | null>): number | null {
  const usable = values.filter((value): value is number => value !== null && Number.isFinite(value));
  return usable.length ? usable.reduce((sum, value) => sum + value, 0) / usable.length : null;
}
function teamProfile(teamId: string, games: any[], summaries: Map<string, Json>): { features: Array<number|null>; usableGames: number } {
  const perGame: Array<Array<number|null>> = [];
  for (const game of games) {
    const summary = summaries.get(String(game.fixtureId));
    if (!summary || !summary.available || !summary.completed || !summary.dateMatches || !summary.eventIdMatches) continue;
    const own = summary.teamStatistics?.find((team:any) => String(team.teamId) === String(teamId));
    const opponent = summary.teamStatistics?.find((team:any) => String(team.teamId) !== String(teamId));
    if (!own || !opponent) continue;
    const ownStats = own.statistics || [];
    const oppStats = opponent.statistics || [];
    perGame.push([
      statValue(ownStats, 'possessionPct'),
      statValue(ownStats, 'totalShots'),
      statValue(ownStats, 'shotsOnTarget'),
      statValue(ownStats, 'passPct'),
      statValue(ownStats, 'wonCorners'),
      statValue(oppStats, 'possessionPct'),
      statValue(oppStats, 'totalShots'),
      statValue(oppStats, 'shotsOnTarget'),
      statValue(ownStats, 'effectiveTackles'),
      statValue(ownStats, 'interceptions'),
      statValue(ownStats, 'effectiveClearance'),
    ]);
  }
  const features = Array.from({length:11},(_,i)=>average(perGame.map((row)=>row[i])));
  return {features,usableGames:perGame.length};
}
function solve(matrix: number[][], vector: number[]): number[] {
  const n=vector.length;
  const a=matrix.map((row,i)=>[...row,vector[i]]);
  for(let col=0;col<n;col++){
    let pivot=col;
    for(let row=col+1;row<n;row++) if(Math.abs(a[row][col])>Math.abs(a[pivot][col])) pivot=row;
    if(Math.abs(a[pivot][col])<1e-12) abort('singular IRLS normal matrix at column '+col);
    [a[col],a[pivot]]=[a[pivot],a[col]];
    const div=a[col][col];
    for(let j=col;j<=n;j++) a[col][j]/=div;
    for(let row=0;row<n;row++) if(row!==col){
      const factor=a[row][col];
      for(let j=col;j<=n;j++) a[row][j]-=factor*a[col][j];
    }
  }
  return a.map(row=>row[n]);
}
function fit(rows: FeatureRow[], side: 'home'|'away') {
  const p=featureNames.length+1;
  const means=featureNames.map((_,i)=>{
    const values=rows.map(row=>row.features[i]).filter((v):v is number=>v!==null&&Number.isFinite(v));
    return values.length?values.reduce((a,b)=>a+b,0)/values.length:0;
  });
  const scales=featureNames.map((_,i)=>{
    const values=rows.map(row=>row.features[i]===null?means[i]:row.features[i] as number);
    const mean=means[i];
    const variance=values.reduce((sum,v)=>sum+(v-mean)**2,0)/Math.max(1,values.length);
    const sd=Math.sqrt(variance);
    return sd>1e-8?sd:1;
  });
  const xRows=rows.map(row=>[1,...row.features.map((v,i)=>((v===null?means[i]:v)-means[i])/scales[i])]);
  let beta=new Array(p).fill(0);
  let iterations=0;
  for(;iterations<100;iterations++){
    const xtwx=Array.from({length:p},()=>new Array(p).fill(0));
    const xtwz=new Array(p).fill(0);
    for(let r=0;r<rows.length;r++){
      const x=xRows[r], offset=Math.log(Math.max(0.05,rows[r].lambda));
      const linear=x.reduce((sum,value,i)=>sum+value*beta[i],0);
      const eta=Math.max(-8,Math.min(5,offset+linear));
      const mu=Math.exp(eta);
      const weight=Math.max(1e-8,mu);
      const working=linear+(rows[r].goals-mu)/mu;
      for(let i=0;i<p;i++){
        xtwz[i]+=weight*x[i]*working;
        for(let j=0;j<p;j++) xtwx[i][j]+=weight*x[i]*x[j];
      }
    }
    for(let i=1;i<p;i++) xtwx[i][i]+=ALPHA;
    const next=solve(xtwx,xtwz);
    const delta=Math.max(...next.map((value,i)=>Math.abs(value-beta[i])));
    beta=next;
    if(delta<1e-8){iterations++;break;}
  }
  return {side,featureNames,means,scales,coefficients:beta,trainingCount:rows.length,iterations,alpha:ALPHA,gamma:GAMMA,maxLogResidual:MAX_LOG_RESIDUAL};
}
function modelResidual(model:any,features:Array<number|null>):number{
  let residual=model.coefficients[0];
  for(let i=0;i<model.featureNames.length;i++){
    const value=features[i]===null?model.means[i]:features[i] as number;
    const standardized=(value-model.means[i])/model.scales[i];
    residual+=standardized*model.coefficients[i+1];
  }
  return Math.max(-model.maxLogResidual,Math.min(model.maxLogResidual,residual))*model.gamma;
}

async function main(){
  const tuning=await readJson(TUNING), snapshotDoc=await readJson(SNAPSHOTS), historyDoc=await readJson(HISTORY);
  const targets:Json[]=tuning.matches.slice(0,1000);
  if(targets.length!==1000) abort('expected first 1,000 frozen tuning fixtures');
  const expectedHash='4dddccfe0f7045dc11d38083f3b0b6fbee10a5c9106e0e09551323f663e4dda7';
  const actualHash=sha256(targets.map(row=>row.fixtureId).join('\n'));
  if(actualHash!==expectedHash) abort('frozen cohort hash mismatch: '+actualHash);
  const snapshots=new Map<string,Json>(snapshotDoc.snapshots.map((row:Json)=>[String(row.fixtureId),row]));
  const summaries=new Map<string,Json>(historyDoc.matches.map((row:Json)=>[String(row.eventId),row]));
  const homeRows:FeatureRow[]=[], awayRows:FeatureRow[]=[];
  let missingSnapshot=0, rejectedCutoff=0, missingHistory=0, skippedLowCoverage=0;
  for(const target of targets){
    const snapshot=snapshots.get(String(target.fixtureId));
    if(!snapshot){missingSnapshot++;continue;}
    const cutoff=Date.parse(snapshot.informationCutoff);
    const eligible=(games:any[])=>games.filter((game:any)=>{
      const t=Date.parse(game.date);
      if(!Number.isFinite(t)||t>cutoff-6*60*60*1000){rejectedCutoff++;return false;}
      const summary=summaries.get(String(game.fixtureId));
      const valid=Boolean(summary?.available&&summary?.completed&&summary?.dateMatches&&summary?.eventIdMatches);
      if(!valid) missingHistory++;
      return valid;
    }).slice(-5);
    const homeGames=eligible(snapshot.home?.last5||[]);
    const awayGames=eligible(snapshot.away?.last5||[]);
    if(homeGames.length<3||awayGames.length<3){skippedLowCoverage++;continue;}
    const hp=teamProfile(String(snapshot.homeTeamId),homeGames,summaries);
    const ap=teamProfile(String(snapshot.awayTeamId),awayGames,summaries);
    if(hp.usableGames<3||ap.usableGames<3){missingHistory++;continue;}
    const actual=target.actual;
    const baseline=target.baselinePoisson;
    const lambdaHome=num(baseline?.lambdaHome),lambdaAway=num(baseline?.lambdaAway);
    const hg=num(actual?.homeGoals),ag=num(actual?.awayGoals);
    if(lambdaHome===null||lambdaAway===null||lambdaHome<=0||lambdaAway<=0||hg===null||ag===null) continue;
    const common={fixtureId:String(target.fixtureId),kickoff:String(target.matchDate)};
    homeRows.push({...common,lambda:lambdaHome,goals:hg,features:[...hp.features.slice(0,5),...ap.features.slice(5)]});
    awayRows.push({...common,lambda:lambdaAway,goals:ag,features:[...ap.features.slice(0,5),...hp.features.slice(5)]});
  }
  if(homeRows.length<700||awayRows.length!==homeRows.length) abort('insufficient paired training cohort: '+homeRows.length);
  const home=fit(homeRows,'home'), away=fit(awayRows,'away');
  const model:any={
    schemaVersion:1,
    modelName:'Tactical residual Poisson B (research only)',
    trainedAt:new Date().toISOString(),
    cohort:{targets:1000,used:homeRows.length,missingSnapshot,missingHistory,skippedLowCoverage,rejectedCutoff,fixtureIdsSha256:sha256(homeRows.map(row=>row.fixtureId).join('\n'))},
    featureNames,
    sourceRules:{priorMatches:5,minimumUsablePriorMatches:3,priorCompletionRequired:true,minimumPriorKickoffBufferHours:6,targetFixtureDataNeverUsed:true},
    lambdaBlend:{alpha:ALPHA,gamma:GAMMA,maxAbsLogResidual:MAX_LOG_RESIDUAL,baselineAnchor:'production Poisson lambda'},
    home,away,
    limitation:'Team tactical profile from prior-match statistics only. Not verified coach identity, coach statements, expected lineup, or direct pressing measurement.',
  };
  const canonical=JSON.stringify(model);
  model.modelSha256=sha256(canonical);
  await mkdir(ROOT,{recursive:true});
  await writeFile(OUTPUT,JSON.stringify(model,null,2)+'\n');
  console.log(JSON.stringify({output:OUTPUT,modelSha256:model.modelSha256,cohort:model.cohort,homeIterations:home.iterations,awayIterations:away.iterations,features:featureNames},null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
