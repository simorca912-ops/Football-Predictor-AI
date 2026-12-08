import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadShadowForecastFactory } from '../src/shared/shadowForecast.ts';
import { pairedBootstrapDifference, holmAdjust } from '../src/shared/forecastEvaluation.ts';

type Fixture={fixtureId:string;league:string;matchDate:string;kickoffUtc:string;homeTeam:string;awayTeam:string;actualHomeGoals:number;actualAwayGoals:number;lambdaHome:number;lambdaAway:number};
type Prediction={p1x2:{home:number;draw:number;away:number};over25:number};
type Joined={fixture:Fixture;partition:'tuning'|'validation';sourceFile:string;sourceFileSha256:string;sourceRow:number;sourceDate:string;sourceHomeTeam:string;sourceAwayTeam:string;sourceTime:string|null;rawOdds:any;fairProbabilities:any;forecast:Prediction};
const DIVISION:Record<string,string>={'eng.1':'E0','esp.1':'SP1','ita.1':'I1','ger.1':'D1','fra.1':'F1','ned.1':'N1','por.1':'P1','tur.1':'T1'};
const TIMEZONE:Record<string,string>={'eng.1':'Europe/London','esp.1':'Europe/Madrid','ita.1':'Europe/Rome','ger.1':'Europe/Berlin','fra.1':'Europe/Paris','ned.1':'Europe/Amsterdam','por.1':'Europe/Lisbon','tur.1':'Europe/Istanbul'};
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const norm=(s:string)=>String(s??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
function tokenSimilarity(a:string,b:string){const aa=new Set(norm(a).split(' ').filter(x=>x.length>1)),bb=new Set(norm(b).split(' ').filter(x=>x.length>1));if(!aa.size||!bb.size)return 0;let overlap=0;for(const x of aa)if(bb.has(x))overlap++;return overlap/(aa.size+bb.size-overlap);}
function parseCsvLine(line:string){const out:string[]=[];let field='',quoted=false;for(let i=0;i<line.length;i++){const c=line[i];if(quoted){if(c==='"'&&line[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;}else if(c==='"')quoted=true;else if(c===','){out.push(field);field='';}else field+=c;}out.push(field);return out;}
function parseDate(value:string){const m=String(value??'').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);if(!m)return null;const y=Number(m[3].length===2?'20'+m[3]:m[3]),mo=Number(m[2]),d=Number(m[1]);const date=new Date(Date.UTC(y,mo-1,d));return date.toISOString().slice(0,10);}
function localKickoff(utc:string,zone:string){const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(utc));const get=(k:string)=>parts.find(p=>p.type===k)?.value??'';return {date:get('year')+'-'+get('month')+'-'+get('day'),time:get('hour')+':'+get('minute')};}
function timeClose(a:string,b:string){const p=(x:string)=>{const m=x.match(/^(\d{1,2}):(\d{2})$/);return m?Number(m[1])*60+Number(m[2]):NaN;};const x=p(a),y=p(b);if(!Number.isFinite(x)||!Number.isFinite(y))return true;const diff=Math.abs(x-y);return Math.min(diff,1440-diff)<=120;}
function number(v:string|undefined){if(v===undefined||v.trim()==='')return null;const n=Number(v);return Number.isFinite(n)?n:null;}
function noVig(odds:number[]){if(odds.some(x=>!Number.isFinite(x)||x<=1))return null;const raw=odds.map(x=>1/x),sum=raw.reduce((a,b)=>a+b,0);return raw.map(x=>x/sum);}
function oneXtwoMetrics(rows:{p:number[];y:number}[]){if(!rows.length)return null;let ll=0,brier=0,rps=0,correct=0;const losses:number[]=[];for(const x of rows){const p=x.p;const loss=-Math.log(Math.max(1e-12,p[x.y]));losses.push(loss);ll+=loss;brier+=p.reduce((s,v,i)=>s+(v-(i===x.y?1:0))**2,0);const c0=p[0]-(x.y<=0?1:0),c1=p[0]+p[1]-(x.y<=1?1:0);rps+=(c0*c0+c1*c1)/2;if(p.indexOf(Math.max(...p))===x.y)correct++;}return {n:rows.length,logLoss:ll/rows.length,brier:brier/rows.length,rps:rps/rows.length,accuracy:correct/rows.length,losses};}
function binaryMetrics(rows:{p:number;y:number}[]){if(!rows.length)return null;let ll=0,brier=0,correct=0;const losses:number[]=[];for(const x of rows){const p=Math.max(1e-12,Math.min(1-1e-12,x.p));const loss=-(x.y?Math.log(p):Math.log(1-p));losses.push(loss);ll+=loss;brier+=(p-x.y)**2;if((p>=.5?1:0)===x.y)correct++;}return {n:rows.length,logLoss:ll/rows.length,brier:brier/rows.length,accuracy:correct/rows.length,losses};}
function summarizeRows(rows:Joined[]){
 const one=rows.filter(x=>x.fairProbabilities.oneXtwo),over=rows.filter(x=>x.fairProbabilities.over25);
 const oneBase=oneXtwoMetrics(one.map(x=>({p:[x.forecast.p1x2.home,x.forecast.p1x2.draw,x.forecast.p1x2.away],y:x.fixture.actualHomeGoals>x.fixture.actualAwayGoals?0:x.fixture.actualHomeGoals===x.fixture.actualAwayGoals?1:2})));
 const oneCombo=oneXtwoMetrics(one.map(x=>({p:[.5*x.forecast.p1x2.home+.5*x.fairProbabilities.oneXtwo[0],.5*x.forecast.p1x2.draw+.5*x.fairProbabilities.oneXtwo[1],.5*x.forecast.p1x2.away+.5*x.fairProbabilities.oneXtwo[2]],y:x.fixture.actualHomeGoals>x.fixture.actualAwayGoals?0:x.fixture.actualHomeGoals===x.fixture.actualAwayGoals?1:2})));
 const badOne=oneBase?.losses.findIndex((x,i)=>!Number.isFinite(x)||!Number.isFinite(oneCombo?.losses[i]));
 if(badOne!==undefined&&badOne>=0){const x=one[badOne];throw Error('Non-finite 1X2 loss '+JSON.stringify({fixtureId:x.fixture.fixtureId,forecast:x.forecast.p1x2,fair:x.fairProbabilities.oneXtwo,y:x.fixture.actualHomeGoals>x.fixture.actualAwayGoals?0:x.fixture.actualHomeGoals===x.fixture.actualAwayGoals?1:2,base:oneBase?.losses[badOne],combo:oneCombo?.losses[badOne]}));}
 const overBase=binaryMetrics(over.map(x=>({p:x.forecast.over25,y:x.fixture.actualHomeGoals+x.fixture.actualAwayGoals>=3?1:0})));
 const overCombo=binaryMetrics(over.map(x=>({p:.5*x.forecast.over25+.5*x.fairProbabilities.over25,y:x.fixture.actualHomeGoals+x.fixture.actualAwayGoals>=3?1:0})));
 const badOver=overBase?.losses.findIndex((x,i)=>!Number.isFinite(x)||!Number.isFinite(overCombo?.losses[i]));
 if(badOver!==undefined&&badOver>=0){const x=over[badOver];throw Error('Non-finite Over 2.5 loss '+JSON.stringify({fixtureId:x.fixture.fixtureId,forecast:x.forecast.over25,fair:x.fairProbabilities.over25,y:x.fixture.actualHomeGoals+x.fixture.actualAwayGoals>=3?1:0,base:overBase?.losses[badOver],combo:overCombo?.losses[badOver]}));}
 const breakdown:any={};for(const [label,market,base,combo] of [['oneXtwo','1X2',oneBase,oneCombo],['over25','Over 2.5',overBase,overCombo]] as const){if(!base||!combo)continue;const invalidIndex=base.losses.findIndex((value,index)=>!Number.isFinite(value)||!Number.isFinite(combo.losses[index]));
  if(base.losses.length!==combo.losses.length||invalidIndex>=0){
   const sourceRows=market==='1X2'?one:over;
   const sample=invalidIndex>=0?sourceRows[invalidIndex]:null;
   throw Error('Odds audit paired-loss diagnostic '+JSON.stringify({market,baseLength:base.losses.length,candidateLength:combo.losses.length,invalidIndex,fixtureId:sample?.fixture.fixtureId,homeTeam:sample?.fixture.homeTeam,awayTeam:sample?.fixture.awayTeam,baseLoss:invalidIndex>=0?base.losses[invalidIndex]:null,candidateLoss:invalidIndex>=0?combo.losses[invalidIndex]:null,forecast:sample?.forecast,fairProbabilities:sample?.fairProbabilities}));
  }
  const paired=pairedBootstrapDifference(base.losses,combo.losses,{replicates:10000,seed:20261208});breakdown[label]={matchedRows:base.n,poisson:stripLosses(base),poissonPlusOdds:stripLosses(combo),relativeLogLossImprovementPct:100*(base.logLoss-combo.logLoss)/base.logLoss,pairedBootstrap:paired};}
 if(oneBase&&oneCombo){const classes:any={};for(const [k,name] of [[0,'homeWin'],[1,'draw'],[2,'awayWin']] as const){const idx=one.map((x,i)=>({x,i})).filter(({x})=>(x.fixture.actualHomeGoals>x.fixture.actualAwayGoals?0:x.fixture.actualHomeGoals===x.fixture.actualAwayGoals?1:2)===k).map(x=>x.i);const avg=(m:any)=>idx.length?idx.reduce((s,i)=>s+m.losses[i],0)/idx.length:null;classes[name]={n:idx.length,poissonLogLoss:avg(oneBase),poissonPlusOddsLogLoss:avg(oneCombo)};}breakdown.oneXtwo.byActualOutcome=classes;}
 return breakdown;
}
function stripLosses(x:any){const {losses,...rest}=x;return rest;}
async function main(){
 const raw=await readFile('artifacts/forecast-audit-v2-exploratory-933.json','utf8'),fixtures=JSON.parse(raw) as Fixture[];
 const report=JSON.parse(await readFile('artifacts/forecast-audit-v2-cycle-10-report.json','utf8'));
 if(fixtures.length!==933||sha(raw)!==report.inputHash)throw Error('Frozen 933 input hash/count mismatch; odds audit blocked');
 const days=[...new Set(fixtures.map(x=>x.matchDate.slice(0,10)))].sort(),t=Math.max(1,Math.min(days.length-2,Math.floor(days.length*.7))),c=Math.max(t+1,Math.min(days.length-1,Math.floor(days.length*.9)));
 const tuningDays=new Set(days.slice(0,t)),validationDays=new Set(days.slice(t,c).concat(days.slice(c)));
 if(fixtures.filter(x=>tuningDays.has(x.matchDate.slice(0,10))).length!==594||fixtures.filter(x=>validationDays.has(x.matchDate.slice(0,10))).length!==339)throw Error('Frozen 594/339 partition changed');
 const build=await loadShadowForecastFactory(),predictions=new Map<string,any>();for(const x of fixtures)predictions.set(x.fixtureId,build(x.lambdaHome,x.lambdaAway));
 const sourceFiles:any={},joined:Joined[]=[],rejections:any[]=[];
 for(const league of Object.keys(DIVISION)){
  const code=DIVISION[league],url='https://www.football-data.co.uk/mmz4281/2627/'+code+'.csv';
  let csv:string;try{const response=await fetch(url);if(!response.ok)throw Error('HTTP '+response.status);csv=await response.text();}catch(e){sourceFiles[league]={division:code,url,status:'unavailable',error:e instanceof Error?e.message:String(e)};continue;}
  const lines=csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/),headers=parseCsvLine(lines[0]).map(x=>x.trim()),ix=(name:string)=>headers.indexOf(name);
  const required=['Date','HomeTeam','AwayTeam','FTHG','FTAG'];const missing=required.filter(x=>ix(x)<0);
  const has1x2=['AvgCH','AvgCD','AvgCA'].every(x=>ix(x)>=0),hasOver=['AvgC>2.5','AvgC<2.5'].every(x=>ix(x)>=0);
  sourceFiles[league]={division:code,url,status:missing.length?'invalid_schema':'downloaded',sha256:sha(csv),retrievedAt:new Date().toISOString(),dataRows:Math.max(0,lines.length-1),hasClosingAverage1X2:has1x2,hasClosingAverageOver25:hasOver,missingRequiredColumns:missing,closingOddsFields:headers.filter(x=>x.startsWith('AvgC')||x.startsWith('B365C'))};
  if(missing.length)continue;
  const map=new Map<string,{cells:string[];line:number}[]>(),byDate=new Map<string,{cells:string[];line:number}[]>(),zone=TIMEZONE[league];
  for(let i=1;i<lines.length;i++){const cells=parseCsvLine(lines[i]);if(cells.length<headers.length)continue;const date=parseDate(cells[ix('Date')]);if(!date)continue;const key=[date,norm(cells[ix('HomeTeam')]),norm(cells[ix('AwayTeam')])].join('|');const row={cells,line:i+1};const list=map.get(key)??[];list.push(row);map.set(key,list);const dateRows=byDate.get(date)??[];dateRows.push(row);byDate.set(date,dateRows);}
  for(const fixture of fixtures.filter(x=>x.league===league)){
   const local=localKickoff(fixture.kickoffUtc,zone),key=[local.date,norm(fixture.homeTeam),norm(fixture.awayTeam)].join('|'),matches=map.get(key)??[];
   if(matches.length!==1){const dateCandidates=(byDate.get(local.date)??[]).map(row=>({row,homeSimilarity:tokenSimilarity(fixture.homeTeam,row.cells[ix('HomeTeam')]),awaySimilarity:tokenSimilarity(fixture.awayTeam,row.cells[ix('AwayTeam')])})).sort((a,b)=>(b.homeSimilarity+b.awaySimilarity)-(a.homeSimilarity+a.awaySimilarity)).slice(0,5).map(x=>({sourceRow:x.row.line,sourceHomeTeam:x.row.cells[ix('HomeTeam')],sourceAwayTeam:x.row.cells[ix('AwayTeam')],sourceTime:(x.row.cells[ix('Time')]??'').trim()||null,sourceScore:[number(x.row.cells[ix('FTHG')]),number(x.row.cells[ix('FTAG')])],homeSimilarity:x.homeSimilarity,awaySimilarity:x.awaySimilarity}));rejections.push({fixtureId:fixture.fixtureId,league,reason:matches.length?'ambiguous_exact_team_date_match':'no_exact_team_date_match',fixtureDate:local.date,fixtureHome:fixture.homeTeam,fixtureAway:fixture.awayTeam,fixtureTime:local.time,fixtureScore:[fixture.actualHomeGoals,fixture.actualAwayGoals],sameDateSourceRows:(byDate.get(local.date)??[]).length,dateCandidates});continue;}
   const source=matches[0],cell=source.cells,sourceTime=(cell[ix('Time')]??'').trim()||null;
   if(sourceTime&&!timeClose(sourceTime,local.time)){rejections.push({fixtureId:fixture.fixtureId,league,reason:'kickoff_time_mismatch',sourceTime,localKickoff:local.time});continue;}
   const hg=number(cell[ix('FTHG')]),ag=number(cell[ix('FTAG')]);
   if(hg!==fixture.actualHomeGoals||ag!==fixture.actualAwayGoals){rejections.push({fixtureId:fixture.fixtureId,league,reason:'full_time_score_mismatch',sourceScore:[hg,ag],frozenScore:[fixture.actualHomeGoals,fixture.actualAwayGoals]});continue;}
   const raw1=has1x2?[number(cell[ix('AvgCH')]),number(cell[ix('AvgCD')]),number(cell[ix('AvgCA')])]:null;
   const rawOver=hasOver?[number(cell[ix('AvgC>2.5')]),number(cell[ix('AvgC<2.5')])]:null;
   const fair1=raw1&&raw1.every((x):x is number=>x!==null)?noVig(raw1):null;
   const fairOver=rawOver&&rawOver.every((x):x is number=>x!==null)?noVig(rawOver):null;
   if(!fair1&&!fairOver){rejections.push({fixtureId:fixture.fixtureId,league,reason:'closing_average_odds_missing'});continue;}
   const forecast=predictions.get(fixture.fixtureId);
   joined.push({fixture,partition:tuningDays.has(fixture.matchDate.slice(0,10))?'tuning':'validation',sourceFile:url,sourceFileSha256:sourceFiles[league].sha256,sourceRow:source.line,sourceDate:cell[ix('Date')],sourceHomeTeam:cell[ix('HomeTeam')],sourceAwayTeam:cell[ix('AwayTeam')],sourceTime,rawOdds:{oneXtwo:raw1,overUnder25:rawOver},fairProbabilities:{oneXtwo:fair1,over25:fairOver?fairOver[0]:null,under25:fairOver?fairOver[1]:null},forecast:{p1x2:forecast.Poisson.p1x2,over25:forecast.Poisson.over25}});
  }
 }
 const partitions:any={};for(const part of ['tuning','validation'] as const){const rows=joined.filter(x=>x.partition===part);const byLeague:any={};for(const league of Object.keys(DIVISION)){const subset=rows.filter(x=>x.fixture.league===league);if(subset.length)byLeague[league]={n:subset.length,...summarizeRows(subset)};}partitions[part]={n:rows.length,...summarizeRows(rows),perLeague:byLeague};}
 for(const part of Object.values(partitions) as any[]){const tests:any[]=[];for(const market of ['oneXtwo','over25'])if(part[market]?.pairedBootstrap)tests.push({market,p:part[market].pairedBootstrap.pValue});const adjusted=holmAdjust(tests.map(x=>x.p));tests.forEach((x,i)=>{part[x.market].pairedBootstrap.holmAdjustedPValue=adjusted[i];});}
 const rejectionReasons=rejections.reduce((acc:any,x:any)=>(acc[x.reason]=(acc[x.reason]??0)+1,acc),{});
 const summary={schema:'forecast-audit-historical-odds-join/v1',generatedAt:new Date().toISOString(),cohort:{frozenRows:fixtures.length,inputHash:report.inputHash,tuningRows:594,validationRows:339,holdoutOpened:false},source:{name:'football-data.co.uk',season:'2026/2027',sourcePageUpdatedAt:'2026-12-07',lineType:'closing market average only',fields:{oneXtwo:['AvgCH','AvgCD','AvgCA'],over25:['AvgC>2.5','AvgC<2.5']},deVig:'Normalize reciprocal decimal odds',blend:'50% Poisson + 50% no-vig market',timeZoneJoin:'Competition local date from kickoffUtc; exact normalized home/away orientation; verify full-time score'},sourceFiles,matchedFixtures:joined.length,matched1X2:joined.filter(x=>x.fairProbabilities.oneXtwo).length,matchedOver25:joined.filter(x=>x.fairProbabilities.over25!==null).length,rejectedFixtures:rejections.length,rejectionReasons,partitions,rejections};
 await mkdir('artifacts',{recursive:true});await writeFile('artifacts/forecast-audit-v2-odds-joined-933.json',JSON.stringify(joined,null,2));await writeFile('artifacts/forecast-audit-v2-odds-report.json',JSON.stringify(summary,null,2));
 console.log('[FORECAST_AUDIT_ODDS]',JSON.stringify({matchedFixtures:summary.matchedFixtures,matched1X2:summary.matched1X2,matchedOver25:summary.matchedOver25,rejectedFixtures:summary.rejectedFixtures,partitions:summary.partitions,sourceFiles:summary.sourceFiles,rejectionReasons:summary.rejectionReasons},null,2));
}
main().catch(e=>{console.error('[FORECAST_AUDIT_ODDS_ABORTED]',e instanceof Error?e.stack:e);process.exitCode=1;});
