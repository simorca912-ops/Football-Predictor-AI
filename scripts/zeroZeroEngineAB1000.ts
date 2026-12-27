import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { buildUnifiedPoissonMatrix } from '../src/shared/poisson.ts';

type J = Record<string, any>;
const ROOT = 'artifacts';
const DATA = ROOT + '/walk-forward/historical-2500-walk-forward-dataset.json';
const SNAP = ROOT + '/snapshots/historical-2500-feature-snapshots.json';
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const TRAIN_N = 1300, TEST_N = 1000, CONCURRENCY = 4;
const EXPECT_TRAIN_HASH = 'd6c69860da3b55c633155c3abfa6fc69e66a2ecf7b9162930fe7b13e46cac752';
const EXPECT_TEST_HASH = '189bf3edc0073298a69a0fbae1434f95e95a953b6fe98a1340d5d95fcd3c2760';
const ENGINE_A_SOURCE_BLOB_SHA = '45cf32f491fc0b939a792f4905c2961bdf6dc7a1';
const FEATURE_NAMES = [
  'attack_goals_per_game','attack_shots_per_game','attack_sot_per_game','attack_sot_rate',
  'attack_goal_per_shot','attack_goal_per_sot','attack_blocked_per_game','attack_corners_per_game',
  'attack_pass_pct','defense_saves_per_game','defense_save_rate','defense_opponent_shots_per_game',
  'defense_opponent_sot_per_game','defense_blocks_per_game','defense_tackles_per_game',
  'defense_interceptions_per_game','defense_clearances_per_game','defense_fouls_per_game',
  'own_halftime_00_rate','opponent_halftime_00_rate'
];
const ALPHA = 0.1, GAMMA = 0.3, MAX_LOG_RESIDUAL = 0.35, MIN_PRIOR_GAMES = 3;

function abort(message:string):never { throw new Error('[ZERO_ZERO_AB_ABORT] ' + message); }
function sha(value:string):string { return createHash('sha256').update(value).digest('hex'); }
async function readJson(path:string):Promise<any> { return JSON.parse(await readFile(path,'utf8')); }
function n(value:unknown):number|null {
  if(value===null||value===undefined||value==='') return null;
  const x=Number(String(value).replace('%','').replace(',','.'));
  return Number.isFinite(x)?x:null;
}
function avg(xs:Array<number|null>):number|null {
  const a=xs.filter((x):x is number=>x!==null&&Number.isFinite(x));
  return a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
}
function ratio(a:number,b:number):number|null { return b>0?a/b:null; }
function hashIds(rows:J[]):string { return sha(rows.map(x=>String(x.fixtureId)).join('\n')); }
function delay(ms:number):Promise<void> { return new Promise(r=>setTimeout(r,ms)); }
async function getJson(url:string):Promise<{data:J;url:string;fetchedAt:string}> {
  let last:unknown;
  for(let i=0;i<4;i++){
    try{
      if(i) await delay(400*i);
      const response=await fetch(url,{headers:{Accept:'application/json','User-Agent':'ZeroZeroEngineABResearch/1.0'},signal:AbortSignal.timeout(25000)});
      if(!response.ok) throw new Error('HTTP '+response.status);
      const data=await response.json() as J;
      if(!data||typeof data!=='object') throw new Error('Invalid ESPN JSON');
      return {data,url,fetchedAt:new Date().toISOString()};
    }catch(e){last=e;}
  }
  throw last instanceof Error?last:new Error(String(last));
}
async function mapLimit<T,R>(items:T[],limit:number,fn:(x:T,i:number)=>Promise<R>):Promise<R[]>{
  const out=new Array<R>(items.length);let next=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(true){const i=next++;if(i>=items.length)return;out[i]=await fn(items[i],i);}
  }));
  return out;
}
function statMap(teams:any[]):any[]{
  return (teams||[]).map(t=>({
    teamId:t.team?.id?String(t.team.id):null,
    teamName:t.team?.displayName||t.team?.name||null,
    stats:(t.statistics||[]).map((s:any)=>({name:String(s.name||''),value:s.displayValue==null?null:String(s.displayValue)}))
  }));
}
function extractSummary(data:J):J{
  const comp=data.header?.competitions?.[0]||{};
  const competitors=(comp.competitors||[]).map((c:any)=>{
    const ls=Array.isArray(c.linescores)?c.linescores:[];
    const first=ls.find((x:any)=>Number(x.period)===1)||ls[0]||null;
    return {
      teamId:c.team?.id?String(c.team.id):null,teamName:c.team?.displayName||null,
      homeAway:c.homeAway||null,goals:n(c.score?.displayValue??c.score?.value),
      halftimeGoals:first?n(first.displayValue??first.value):null,
      lineScores:ls.map((x:any)=>({period:n(x.period),value:n(x.displayValue??x.value)}))
    };
  });
  return {
    eventId:String(data.header?.id||comp.id||''),
    eventDate:comp.date||null,
    completed:comp.status?.type?.completed===true,
    competitors,
    teamStatistics:statMap(data.boxscore?.teams||[]),
    hasHalftimeScores:competitors.length===2&&competitors.every((c:any)=>c.halftimeGoals!==null)
  };
}
function stat(stats:any[],name:string):number|null{
  const x=stats.find((v:any)=>v.name===name);
  return x?n(x.value):null;
}
async function main(){
  const [dataset,snapshotDoc]=await Promise.all([readJson(DATA),readJson(SNAP)]);
  const snapshots=new Map<string,J>(snapshotDoc.snapshots.map((x:J)=>[String(x.fixtureId),x]));
  const joined:J[]=dataset.matches.filter((x:J)=>snapshots.has(String(x.fixtureId)))
    .sort((a:J,b:J)=>(String(a.matchDate)<String(b.matchDate)?-1:String(a.matchDate)>String(b.matchDate)?1:String(a.fixtureId)<String(b.fixtureId)?-1:String(a.fixtureId)>String(b.fixtureId)?1:0));
  if(joined.length!==2382) abort('Frozen fixture/snapshot join changed: expected 2382, got '+joined.length);
  const training=joined.slice(0,TRAIN_N),test=joined.slice(-TEST_N),gap=joined.slice(TRAIN_N,-TEST_N);
  if(training.length!==1300||test.length!==1000||gap.length!==82) abort('Unexpected chronological cohort sizes.');
  if(hashIds(training)!==EXPECT_TRAIN_HASH) abort('Training cohort hash mismatch: '+hashIds(training));
  if(hashIds(test)!==EXPECT_TEST_HASH) abort('Test cohort hash mismatch: '+hashIds(test));
  if(!(Date.parse(training[training.length-1].matchDate)<Date.parse(test[0].matchDate))) abort('Training/test chronology overlap.');
  const targets=[...training,...test];
  const eventMeta=new Map<string,J>();
  let links=0,cutoffViolations=0,missingSnapshots=0;
  for(const target of targets){
    const s=snapshots.get(String(target.fixtureId));
    if(!s){missingSnapshots++;continue;}
    const cutoff=Date.parse(s.informationCutoff);
    for(const side of ['home','away']){
      for(const game of (s[side]?.last5||[])){
        links++;
        const gameTime=Date.parse(game.date);
        if(!Number.isFinite(gameTime)||gameTime>cutoff-6*60*60*1000) cutoffViolations++;
        const id=String(game.fixtureId).split('::').pop();
        const current=eventMeta.get(id)||{eventId:id,leagueSlug:String(s.leagueSlug),kickoff:String(game.date),usedBy:[]};
        current.usedBy.push(String(target.fixtureId));eventMeta.set(id,current);
      }
    }
  }
  if(missingSnapshots||cutoffViolations) abort('Snapshot/cutoff integrity failure. missing='+missingSnapshots+' cutoff='+cutoffViolations);
  const priorFixtures=[...eventMeta.values()];
  console.log('[AB_COHORT]',JSON.stringify({training:training.length,test:test.length,gap:gap.length,trainingHash:EXPECT_TRAIN_HASH,testHash:EXPECT_TEST_HASH,priorUnique:priorFixtures.length,priorLinks:links}));
  let successful=0,failed=0,requestCount=0;
  const summaries=await mapLimit(priorFixtures,CONCURRENCY,async(fixture:J)=>{
    const urls=[ESPN+'all/summary?event='+encodeURIComponent(fixture.eventId),ESPN+encodeURIComponent(fixture.leagueSlug)+'/summary?event='+encodeURIComponent(fixture.eventId)];
    let result:any=null,last='';
    for(const url of urls){
      requestCount++;
      try{result=await getJson(url);break;}catch(e){last=String(e);}
    }
    if(!result){failed++;return {eventId:fixture.eventId,available:false,error:last};}
    const extracted=extractSummary(result.data);
    const expected=Date.parse(fixture.kickoff),actual=extracted.eventDate?Date.parse(extracted.eventDate):NaN;
    const dateMatches=Number.isFinite(actual)&&Math.abs(actual-expected)<=6*60*60*1000;
    const eventIdMatches=!extracted.eventId||extracted.eventId===fixture.eventId;
    if(extracted.completed&&dateMatches&&eventIdMatches) successful++;
    return {...fixture,available:true,fetchedAt:result.fetchedAt,endpoint:result.url,dateMatches,eventIdMatches,...extracted};
  });
  const summaryMap=new Map<string,J>(summaries.map((x:J)=>[String(x.eventId),x]));
  const historyFailures=summaries.filter((x:J)=>!x.available||!x.completed||!x.dateMatches||!x.eventIdMatches).length;
  console.log('[AB_HISTORY]',JSON.stringify({uniquePrior:priorFixtures.length,successful,failed,historyFailures,requestCount}));
  function profile(teamId:string,games:J[],cutoff:string):{values:Array<number|null>;usableGames:number;htGames:number}{
    const rows:J[]=[];
    const cutoffMs=Date.parse(cutoff);
    for(const game of games.slice(-5)){
      const gameTime=Date.parse(game.date);
      if(!Number.isFinite(gameTime)||gameTime>cutoffMs-6*60*60*1000) continue;
      const s=summaryMap.get(String(game.fixtureId).split('::').pop());
      if(!s?.available||!s.completed||!s.dateMatches||!s.eventIdMatches) continue;
      const own=s.teamStatistics?.find((x:any)=>String(x.teamId)===String(teamId));
      const opp=s.teamStatistics?.find((x:any)=>String(x.teamId)!==String(teamId));
      const ownComp=s.competitors?.find((x:any)=>String(x.teamId)===String(teamId));
      const oppComp=s.competitors?.find((x:any)=>String(x.teamId)!==String(teamId));
      if(!own||!opp) continue;
      const os=own.stats||[],ps=opp.stats||[];
      const ownShots=stat(os,'totalShots'),ownSot=stat(os,'shotsOnTarget');
      const oppShots=stat(ps,'totalShots'),oppSot=stat(ps,'shotsOnTarget');
      const goalsFor=n(game.gf)??ownComp?.goals??null,goalsAgainst=n(game.ga)??oppComp?.goals??null;
      if(ownShots===null||ownSot===null||oppShots===null||oppSot===null||goalsFor===null||goalsAgainst===null) continue;
      const htAvailable=Boolean(s.hasHalftimeScores&&ownComp?.halftimeGoals!==null&&ownComp?.halftimeGoals!==undefined&&oppComp?.halftimeGoals!==null&&oppComp?.halftimeGoals!==undefined);
      rows.push({gf:goalsFor,ga:goalsAgainst,shots:ownShots,sot:ownSot,oppShots,oppSot,
        saves:stat(os,'saves'),blocked:stat(os,'blockedShots'),oppBlocked:stat(ps,'blockedShots'),
        corners:stat(os,'wonCorners'),passPct:stat(os,'passPct'),tackles:stat(os,'effectiveTackles'),
        interceptions:stat(os,'interceptions'),clearances:stat(os,'effectiveClearance'),fouls:stat(os,'foulsCommitted'),
        ht0:htAvailable&&s.competitors.every((x:any)=>x.halftimeGoals===0),
        htAvailable,htFor:htAvailable?ownComp.halftimeGoals:null,
        htAgainst:htAvailable?oppComp.halftimeGoals:null});
    }
    const count=rows.length,sum=(k:string)=>rows.reduce((z,x)=>z+(typeof x[k]==='number'?x[k]:0),0);
    const known=(k:string)=>rows.filter(x=>typeof x[k]==='number').length;
    const avgKey=(k:string)=>known(k)?sum(k)/known(k):null;
    const htRows=rows.filter(x=>x.htAvailable);
    const goals=sum('gf'),shots=sum('shots'),sot=sum('sot'),oppSot=sum('oppSot');
    const values=[
      avgKey('gf'),avgKey('shots'),avgKey('sot'),ratio(sot,shots),ratio(goals,shots),ratio(goals,sot),
      avgKey('blocked'),avgKey('corners'),avg(rows.map(x=>x.passPct)),
      avgKey('saves'),ratio(sum('saves'),oppSot),avgKey('oppShots'),avgKey('oppSot'),
      avgKey('oppBlocked'),avgKey('tackles'),avgKey('interceptions'),avgKey('clearances'),avgKey('fouls'),
      htRows.length?htRows.filter(x=>x.ht0).length/htRows.length:null,
      htRows.length?avg(htRows.map(x=>x.htFor)):null
    ];
    return {values,usableGames:count,htGames:htRows.length};
  }
  function makeRows(targetsIn:J[],role:'home'|'away'){
    const out:J[]=[];
    for(const t of targetsIn){
      const s=snapshots.get(String(t.fixtureId));
      const hp=profile(String(s.homeTeamId),s.home.last5||[],s.informationCutoff);
      const ap=profile(String(s.awayTeamId),s.away.last5||[],s.informationCutoff);
      if(hp.usableGames<MIN_PRIOR_GAMES||ap.usableGames<MIN_PRIOR_GAMES) continue;
      const homeFeatures=[...hp.values.slice(0,9),...ap.values.slice(9,18),hp.values[18],ap.values[18]];
      const awayFeatures=[...ap.values.slice(0,9),...hp.values.slice(9,18),ap.values[18],hp.values[18]];
      const base=t.baselinePoisson,actual=t.actual;
      const lh=n(base?.lambdaHome),la=n(base?.lambdaAway),hg=n(actual?.homeGoals),ag=n(actual?.awayGoals);
      if(lh===null||la===null||hg===null||ag===null||lh<=0||la<=0) continue;
      const common={fixtureId:String(t.fixtureId),eventId:String(t.eventId),leagueSlug:String(t.leagueSlug),matchDate:String(t.matchDate),actual,baselinePoisson:base};
      if(role==='home') out.push({...common,lambda:lh,goals:hg,features:homeFeatures,homePrior:hp.usableGames,awayPrior:ap.usableGames});
      else out.push({...common,lambda:la,goals:ag,features:awayFeatures,homePrior:hp.usableGames,awayPrior:ap.usableGames});
    }
    return out;
  }
  const trainHome=makeRows(training,'home'),trainAway=makeRows(training,'away');
  const testHome=makeRows(test,'home'),testAway=makeRows(test,'away');
  if(trainHome.length<1200||trainAway.length!==trainHome.length) abort('Insufficient training feature coverage: '+trainHome.length+'/1300');
  if(testHome.length!==TEST_N||testAway.length!==TEST_N) abort('Need exactly 1000 paired test fixtures with >=3 prior matches per team. Home='+testHome.length+' away='+testAway.length);
  function solve(matrix:number[][],vector:number[]):number[]{
    const n0=vector.length,a=matrix.map((r,i)=>[...r,vector[i]]);
    for(let c=0;c<n0;c++){
      let p=c;for(let r=c+1;r<n0;r++)if(Math.abs(a[r][c])>Math.abs(a[p][c]))p=r;
      if(Math.abs(a[p][c])<1e-12)abort('Singular ridge matrix at '+c);
      [a[c],a[p]]=[a[p],a[c]];const d=a[c][c];for(let j=c;j<=n0;j++)a[c][j]/=d;
      for(let r=0;r<n0;r++)if(r!==c){const f=a[r][c];for(let j=c;j<=n0;j++)a[r][j]-=f*a[c][j];}
    }
    return a.map(r=>r[n0]);
  }
  function fit(rows:J[],side:string):J{
    const p=FEATURE_NAMES.length+1;
    const means=FEATURE_NAMES.map((_,i)=>avg(rows.map(r=>r.features[i])));
    const safeMeans=means.map(x=>x??0);
    const scales=FEATURE_NAMES.map((_,i)=>{
      const xs=rows.map(r=>r.features[i]??safeMeans[i]);const m=safeMeans[i];
      const sd=Math.sqrt(xs.reduce((z,x)=>z+(x-m)**2,0)/xs.length);return sd>1e-8?sd:1;
    });
    const xs=rows.map(r=>[1,...r.features.map((v:number|null,i:number)=>((v??safeMeans[i])-safeMeans[i])/scales[i])]);
    let beta=new Array(p).fill(0),iterations=0;
    for(;iterations<100;iterations++){
      const mat=Array.from({length:p},()=>new Array(p).fill(0)),vec=new Array(p).fill(0);
      for(let r=0;r<rows.length;r++){
        const x=xs[r],offset=Math.log(Math.max(.05,rows[r].lambda));
        const linear=x.reduce((z,v,i)=>z+v*beta[i],0),mu=Math.exp(Math.max(-6,Math.min(3,offset+linear)));
        const w=Math.max(1e-8,mu),working=linear+(rows[r].goals-mu)/mu;
        for(let i=0;i<p;i++){vec[i]+=w*x[i]*working;for(let j=0;j<p;j++)mat[i][j]+=w*x[i]*x[j];}
      }
      for(let i=1;i<p;i++)mat[i][i]+=ALPHA;
      const next=solve(mat,vec),delta=Math.max(...next.map((v,i)=>Math.abs(v-beta[i])));beta=next;
      if(delta<1e-8){iterations++;break;}
    }
    return {side,featureNames:FEATURE_NAMES,means:safeMeans,scales,coefficients:beta,trainingCount:rows.length,iterations,alpha:ALPHA,gamma:GAMMA,maxLogResidual:MAX_LOG_RESIDUAL};
  }
  const modelHome=fit(trainHome,'home'),modelAway=fit(trainAway,'away');
  function adjustedLambda(model:J,features:Array<number|null>,base:number):number{
    let residual=model.coefficients[0];
    for(let i=0;i<FEATURE_NAMES.length;i++)residual+=((features[i]??model.means[i])-model.means[i])/model.scales[i]*model.coefficients[i+1];
    const delta=Math.max(-MAX_LOG_RESIDUAL,Math.min(MAX_LOG_RESIDUAL,residual))*GAMMA;
    return Number(Math.max(.25,Math.min(4.2,base*Math.exp(delta))).toFixed(2));
  }
  const predictions:J[]=[];
  for(let i=0;i<TEST_N;i++){
    const h=testHome[i],a=testAway[i];
    if(h.fixtureId!==a.fixtureId)abort('Home/away pairing mismatch at '+i);
    const base=h.baselinePoisson,lh=adjustedLambda(modelHome,h.features,n(base.lambdaHome)!),la=adjustedLambda(modelAway,a.features,n(base.lambdaAway)!);
    const matrix=buildUnifiedPoissonMatrix(lh,la,14);
    predictions.push({
      fixtureId:h.fixtureId,eventId:h.eventId,leagueSlug:h.leagueSlug,matchDate:h.matchDate,actual:h.actual,
      A:{lambdaHome:n(base.lambdaHome),lambdaAway:n(base.lambdaAway),homeWinProb:n(base.homeWinProb),drawProb:n(base.drawProb),awayWinProb:n(base.awayWinProb),over25Prob:n(base.over25Prob),bttsYesProb:n(base.bttsYesProb),topCorrectScores:base.topCorrectScores,p00:Math.exp(-n(base.lambdaHome)!-n(base.lambdaAway)!)},
      B:{lambdaHome:lh,lambdaAway:la,homeWinProb:matrix.markets.homeWinProb,drawProb:matrix.markets.drawProb,awayWinProb:matrix.markets.awayWinProb,over25Prob:matrix.markets.over25Prob,bttsYesProb:matrix.markets.bttsYesProb,topCorrectScores:matrix.topCorrectScores,p00:Math.exp(-lh-la)}
    });
  }
  function auc(rows:J[],key:string):number|null{
    const pos=rows.filter(r=>r.actual.homeGoals===0&&r.actual.awayGoals===0),neg=rows.filter(r=>!(r.actual.homeGoals===0&&r.actual.awayGoals===0));
    if(!pos.length||!neg.length)return null;let wins=0;
    for(const p of pos)for(const q of neg){const x=p[key].p00,y=q[key].p00;wins+=x>y?1:x===y?.5:0;}
    return wins/(pos.length*neg.length);
  }
  function metricRows(rows:J[],key:'A'|'B'):J[]{
    return rows.map(r=>{
      const p=r[key],y=r.actual,oh=y.outcome==='1'?1:0,dx=y.outcome==='X'?1:0,aw=y.outcome==='2'?1:0;
      const ph=p.homeWinProb/100,pd=p.drawProb/100,pa=p.awayWinProb/100,po=p.over25Prob/100,pb=p.bttsYesProb/100;
      const yo=y.totalGoals>=3?1:0,yb=y.homeGoals>0&&y.awayGoals>0?1:0,y00=y.homeGoals===0&&y.awayGoals===0?1:0;
      const actualProb=oh?ph:dx?pd:pa;
      const ranked=p.topCorrectScores||[],rank=ranked.findIndex((s:any)=>s.homeGoals===y.homeGoals&&s.awayGoals===y.awayGoals);
      return {
        accuracy1X2:Number((ph>=pd&&ph>=pa?'1':pd>=pa?'X':'2')===y.outcome),
        brier1X2:(ph-oh)**2+(pd-dx)**2+(pa-aw)**2,logLoss1X2:-Math.log(Math.max(1e-12,actualProb)),
        accuracyOver25:Number((po>=.5)===(yo===1)),brierOver25:(po-yo)**2,logLossOver25:-(yo?Math.log(Math.max(1e-12,po)):Math.log(Math.max(1e-12,1-po))),
        accuracyBtts:Number((pb>=.5)===(yb===1)),brierBtts:(pb-yb)**2,logLossBtts:-(yb?Math.log(Math.max(1e-12,pb)):Math.log(Math.max(1e-12,1-pb))),
        brier00:(p.p00-y00)**2,logLoss00:-(y00?Math.log(Math.max(1e-12,p.p00)):Math.log(Math.max(1e-12,1-p.p00))),
        p00:p.p00,actual00:y00,top1:Number(rank===0),top5:Number(rank>=0)
      };
    });
  }
  function summarize(rows:J[],key:'A'|'B'):J{
    const xs=metricRows(rows,key),mean=(k:string)=>xs.reduce((z,x)=>z+x[k],0)/xs.length;
    const positives=xs.filter(x=>x.actual00===1).length;
    const threshold=.12,tp=xs.filter(x=>x.actual00&&x.p00>=threshold).length,fp=xs.filter(x=>!x.actual00&&x.p00>=threshold).length,fn=xs.filter(x=>x.actual00&&x.p00<threshold).length;
    const bins=Array.from({length:10},(_,i)=>({from:i/10,to:(i+1)/10,rows:xs.filter(x=>x.p00>=i/10&&(i===9?x.p00<=1:x.p00<(i+1)/10))}));
    const calibration=bins.filter(b=>b.rows.length).map(b=>({range:(b.from*100)+'-'+(b.to*100)+'%',n:b.rows.length,meanPredicted:b.rows.reduce((z,x)=>z+x.p00,0)/b.rows.length,observed:b.rows.reduce((z,x)=>z+x.actual00,0)/b.rows.length}));
    const ece=calibration.reduce((z,b)=>z+b.n/xs.length*Math.abs(b.meanPredicted-b.observed),0);
    return {
      matches:xs.length,zeroZeroCount:positives,zeroZeroRate:positives/xs.length,
      oneXtwo:{accuracy:mean('accuracy1X2'),brier:mean('brier1X2'),logLoss:mean('logLoss1X2')},
      over25:{accuracy:mean('accuracyOver25'),brier:mean('brierOver25'),logLoss:mean('logLossOver25')},
      btts:{accuracy:mean('accuracyBtts'),brier:mean('brierBtts'),logLoss:mean('logLossBtts')},
      zeroZero:{brier:mean('brier00'),logLoss:mean('logLoss00'),auc:auc(rows,key),ece,threshold:.12,precision:tp/(tp+fp||1),recall:tp/(tp+fn||1),f1:(2*tp)/(2*tp+fp+fn||1),predictedAtOrAboveThreshold:tp+fp},
      exactScore:{top1Hits:xs.reduce((z,x)=>z+x.top1,0),top1Rate:mean('top1'),top5Hits:xs.reduce((z,x)=>z+x.top5,0),top5Rate:mean('top5')},
      zeroZeroCalibration:calibration
    };
  }
  const metricsA=summarize(predictions,'A'),metricsB=summarize(predictions,'B');
  const keys=['accuracy1X2','brier1X2','logLoss1X2','accuracyOver25','brierOver25','logLossOver25','accuracyBtts','brierBtts','logLossBtts','brier00','logLoss00','top1','top5'];
  const pa=metricRows(predictions,'A'),pb=metricRows(predictions,'B');
  let seed=20261227;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  const boot:any={replicates:2000,unit:'paired fixture bootstrap',delta:'B minus A',intervals:{}};
  for(const key of keys){
    const samples:number[]=[];
    for(let b=0;b<2000;b++){let sum=0;for(let i=0;i<TEST_N;i++){const j=Math.floor(rand()*TEST_N);sum+=pb[j][key]-pa[j][key];}samples.push(sum/TEST_N);}
    samples.sort((x,y)=>x-y);boot.intervals[key]={meanDelta:pb.reduce((z,x,i)=>z+x[key]-pa[i][key],0)/TEST_N,ci95:[samples[49],samples[1949]]};
  }
  const byLeague:J={};
  for(const league of [...new Set(predictions.map(x=>x.leagueSlug))].sort()){
    const subset=predictions.filter(x=>x.leagueSlug===league);
    byLeague[league]={n:subset.length,zeroZeroN:subset.filter(x=>x.actual.homeGoals===0&&x.actual.awayGoals===0).length,A:summarize(subset,'A').zeroZero,B:summarize(subset,'B').zeroZero};
  }
  const featureEffects=(model:J)=>model.featureNames.map((name:string,i:number)=>({feature:name,coefficient:model.coefficients[i+1]})).sort((a:J,b:J)=>Math.abs(b.coefficient)-Math.abs(a.coefficient));
  const report={
    status:'ZERO_ZERO_ENGINE_AB_1000_COMPLETE',
    researchOnly:true,productionChanged:false,merged:false,deployed:false,oddsUsed:false,
    cohort:{trainingCount:TRAIN_N,testCount:TEST_N,embargoCount:gap.length,trainingFrom:training[0].matchDate,trainingTo:training[training.length-1].matchDate,testFrom:test[0].matchDate,testTo:test[test.length-1].matchDate,trainingFixtureIdsSha256:EXPECT_TRAIN_HASH,testFixtureIdsSha256:EXPECT_TEST_HASH,strictChronologicalSeparation:true},
    sourceIntegrity:{engineA:'saved baselinePoisson output from the production historical walk-forward path',engineASourceBlobSha:ENGINE_A_SOURCE_BLOB_SHA,engineB:'production Poisson matrix with research-only pre-match residual adjustment',poissonProbabilityConversion:'imported unchanged from src/shared/poisson.ts',cutoffHours:6,minimumPriorMatches:MIN_PRIOR_GAMES,targetFixtureStatsNeverUsed:true,oddsNeverUsed:true},
    dataCollection:{priorUniqueFixtures:priorFixtures.length,priorLinks:links,successfulCompletedSummaries:successful,failedRequests:failed,invalidOrIncompleteSummaries:historyFailures,requestCount,cutoffViolations,missingTargetSnapshots:missingSnapshots,featuresTrainHome:trainHome.length,featuresTest:predictions.length,meanPriorGames:predictions.reduce((z,x)=>z+testHome.find(y=>y.fixtureId===x.fixtureId)!.homePrior+testAway.find(y=>y.fixtureId===x.fixtureId)!.awayPrior,0)/(2*predictions.length)},
    modelB:{features:FEATURE_NAMES,featureCount:FEATURE_NAMES.length,alpha:ALPHA,gamma:GAMMA,maxAbsLogResidual:MAX_LOG_RESIDUAL,lambdaClamp:[.25,4.2],homeTraining:modelHome,awayTraining:modelAway,largestHomeCoefficients:featureEffects(modelHome).slice(0,10),largestAwayCoefficients:featureEffects(modelAway).slice(0,10)},
    metrics:{A:metricsA,B:metricsB,pairedBootstrap:boot},
    byLeague,
    interpretation:'Historical paired challenger evaluation only. B is not promoted. Any apparent gain must be checked against the paired intervals and data-coverage limitations; this is not prospective proof.',
    caveats:['The historical production baseline has been benchmarked in earlier work; this is a challenger comparison, not a pristine never-seen evaluation for Engine A.','ESPN prior-match summaries are retrieved now. Fixture completion and six-hour ordering are verified, but historical source publication timestamps are not available.','Halftime 0-0 feature is used only when ESPN supplies first-period linescores; missing values are imputed from training-only means.']
  };
  const model={name:'Zero-zero tactical residual Poisson B',trainingCount:TRAIN_N,featureNames:FEATURE_NAMES,alpha:ALPHA,gamma:GAMMA,maxAbsLogResidual:MAX_LOG_RESIDUAL,home:modelHome,away:modelAway,sha256:sha(JSON.stringify({modelHome,modelAway,FEATURE_NAMES,ALPHA,GAMMA,MAX_LOG_RESIDUAL}))};
  const vectors={training:trainHome.map((x,i)=>({fixtureId:x.fixtureId,homeFeatures:x.features,awayFeatures:trainAway[i].features,lambdaHome:x.lambda,lambdaAway:trainAway[i].lambda,homeGoals:x.goals,awayGoals:trainAway[i].goals})),test:testHome.map((x,i)=>({fixtureId:x.fixtureId,homeFeatures:x.features,awayFeatures:testAway[i].features}))};
  await mkdir(ROOT,{recursive:true});
  await writeFile(ROOT+'/zero-zero-engine-ab-report.json',JSON.stringify(report,null,2)+'\n');
  await writeFile(ROOT+'/zero-zero-engine-ab-predictions.json',JSON.stringify(predictions,null,2)+'\n');
  await writeFile(ROOT+'/zero-zero-engine-ab-model.json',JSON.stringify(model,null,2)+'\n');
  await writeFile(ROOT+'/zero-zero-engine-ab-feature-vectors.json',JSON.stringify(vectors)+'\n');
  console.log('[ZERO_ZERO_ENGINE_AB_RESULT]',JSON.stringify({status:report.status,training:TRAIN_N,test:TEST_N,priorUnique:priorFixtures.length,summaryFailures:failed,historyFailures,metrics:report.metrics},null,2));
  if(predictions.length!==1000||failed>0||cutoffViolations>0) abort('Final integrity gate failed.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
