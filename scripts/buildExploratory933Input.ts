import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { runHistoricalWalkForwardBacktest, invalidateFootballDataCache } from '../server/footballData.ts';

type Saved={status:number;statusText:string;headers:[string,string][];body:string};
const leagues=['eng.1','esp.1','ita.1','ger.1','fra.1','uefa.champions','ksa.1','ned.1','por.1','tur.1'];
const nativeFetch=globalThis.fetch.bind(globalThis);
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function main(){
 const args=process.argv.slice(2),snapshotPath=args[args.indexOf('--snapshot')+1];
 if(!snapshotPath)throw new Error('Usage: npm run audit:build-exploratory -- --snapshot <frozen-espn-snapshot.json>');
 const snapshotRaw=await readFile(snapshotPath,'utf8');
 const snapshotSha=createHash('sha256').update(snapshotRaw).digest('hex');
 if(snapshotSha!=='adc4d6cdfb1d18dcc4c4b01829238a9056baaf7c3a00e15a620da0e0e641fec0')throw new Error('Frozen ESPN snapshot SHA-256 mismatch');
 const snapshot=JSON.parse(snapshotRaw) as {capturedAt:string;responses:Record<string,Saved>};
 const saved=new Map(Object.entries(snapshot.responses));
 if(!snapshot.capturedAt||saved.size<100)throw new Error('Frozen ESPN snapshot is missing or incomplete');
 globalThis.fetch=async(input:RequestInfo|URL,init?:RequestInit):Promise<Response>=>{
  const url=typeof input==='string'?input:input instanceof URL?input.toString():input.url;
  if(!url.includes('site.api.espn.com/apis/site/v2/sports/soccer/'))return nativeFetch(input,init);
  const hit=saved.get(url);
  if(!hit)throw new Error('Exploratory frozen snapshot miss; live ESPN fallback is forbidden: '+url);
  return new Response(Buffer.from(hit.body,'base64'),{status:hit.status,statusText:hit.statusText,headers:hit.headers});
 };
 const byId=new Map<string,any>();
 for(const league of leagues){
  invalidateFootballDataCache();
  const result=await runHistoricalWalkForwardBacktest(league,120,{persist:false});
  for(const r of result.previewRecords??[]){
   if(!r.actualResult||!r.adjustedPoisson||!Number.isFinite(r.adjustedPoisson.lambdaHome)||!Number.isFinite(r.adjustedPoisson.lambdaAway))continue;
   const kickoffUtc=String(r.matchDate),matchDate=kickoffUtc.slice(0,10),fixtureId=league+':'+String(r.eventId);
   const predictedAt=String(r.predictedAt??'');
   if(!Number.isFinite(Date.parse(kickoffUtc))||!Number.isFinite(Date.parse(predictedAt))||Date.parse(predictedAt)>=Date.parse(kickoffUtc))throw new Error('Invalid walk-forward cutoff for '+fixtureId);
   const row={
    fixtureId,matchDate,kickoffUtc,league,
    homeTeamId:String(r.homeTeamId),awayTeamId:String(r.awayTeamId),
    homeTeam:String(r.homeTeamNameEn??r.homeTeamId),awayTeam:String(r.awayTeamNameEn??r.awayTeamId),
    lambdaHome:Number(r.adjustedPoisson.lambdaHome),lambdaAway:Number(r.adjustedPoisson.lambdaAway),
    actualHomeGoals:Number(r.actualResult.homeGoals),actualAwayGoals:Number(r.actualResult.awayGoals),
    predictionCapturedAt:predictedAt,preKickoffSnapshotHash:sha({fixtureId,kickoffUtc,predictedAt,lambdaHome:r.adjustedPoisson.lambdaHome,lambdaAway:r.adjustedPoisson.lambdaAway}),
    sourceCohort:'exploratory-933' as const,walkForwardAsOf:true,historyCutoffUtc:predictedAt
   };
   if(!Number.isInteger(row.actualHomeGoals)||row.actualHomeGoals<0||!Number.isInteger(row.actualAwayGoals)||row.actualAwayGoals<0)continue;
   if(byId.has(fixtureId))throw new Error('Duplicate fixture in frozen exploratory cohort: '+fixtureId);
   byId.set(fixtureId,row);
  }
  console.log('[EXPLORATORY_933_LEAGUE]',league,'rows',result.previewRecords?.length??0);
 }
 const rows=[...byId.values()].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const maxDate=rows.at(-1)?.matchDate;
 const cohortManifest=JSON.parse(await readFile('artifacts/forecast-audit-v2-holdout-manifest.json','utf8'));
 if(rows.length!==933)throw new Error('Expected exactly 933 unique frozen fixtures, received '+rows.length);
 if(maxDate!==cohortManifest.exploration.inclusiveMaxMatchDate||maxDate>=cohortManifest.holdout.startDateInclusive)throw new Error('Frozen 933 cohort / holdout boundary mismatch: maxDate='+maxDate+' holdoutStart='+cohortManifest.holdout.startDateInclusive);
 const inputHash=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
 await mkdir('artifacts',{recursive:true});
 await writeFile('artifacts/forecast-audit-v2-exploratory-933.json',JSON.stringify(rows));
 const report={status:'EXPLORATORY_INPUT_BUILT_NOT_SCORED',snapshotCapturedAt:snapshot.capturedAt,snapshotResponses:saved.size,snapshotSha256:snapshotSha,fixtureCount:rows.length,leagueCount:new Set(rows.map(x=>x.league)).size,firstMatchDate:rows[0].matchDate,lastMatchDate:maxDate,inputSha256:inputHash,walkForwardSource:'runHistoricalWalkForwardBacktest; strictly prior fixtures; six-hour completion buffer; target result read after forecast',holdoutStartDate:cohortManifest.holdout.startDateInclusive,holdoutRowsRead:0};
 await writeFile('artifacts/forecast-audit-v2-exploratory-933-manifest.json',JSON.stringify(report,null,2));
 console.log('[EXPLORATORY_933_INPUT]',JSON.stringify(report));
}
main().catch(e=>{console.error('[EXPLORATORY_933_BUILD_ABORTED]',e instanceof Error?e.stack:e);process.exitCode=1;});
