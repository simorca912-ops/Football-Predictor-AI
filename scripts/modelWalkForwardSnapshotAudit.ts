import { mkdir, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';

type SavedResponse = { status: number; statusText: string; headers: [string, string][]; bodyBase64: string };
const snapshot = new Map<string, SavedResponse>();
const nativeFetch = globalThis.fetch.bind(globalThis);
let replayOnly = false;
function toResponse(saved: SavedResponse): Response {
  return new Response(Buffer.from(saved.bodyBase64, 'base64'), { status: saved.status, statusText: saved.statusText, headers: saved.headers });
}
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (!url.includes('site.api.espn.com/apis/site/v2/sports/soccer/')) return nativeFetch(input, init);
  const existing = snapshot.get(url);
  if (existing) return toResponse(existing);
  if (replayOnly) throw new Error('Frozen ESPN snapshot is missing URL: ' + url);
  const response = await nativeFetch(input, init);
  const saved: SavedResponse = {
    status: response.status, statusText: response.statusText,
    headers: Array.from(response.headers.entries()),
    bodyBase64: Buffer.from(await response.clone().arrayBuffer()).toString('base64'),
  };
  // Do not freeze transient throttling/server errors; the caller's retry must
  // be able to reach ESPN again before the snapshot is considered complete.
  if (response.ok || (response.status !== 429 && response.status < 500)) snapshot.set(url, saved);
  return toResponse(saved);
};

const { runHistoricalWalkForwardBacktest, invalidateFootballDataCache } = await import('../server/footballData.ts');
const leagues = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'] as const;
const oneHour = 60 * 60 * 1000, sixHours = 6 * 60 * 60 * 1000;
function collectEventIds(value: unknown, ids: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) { for (const item of value) collectEventIds(item, ids); return; }
  const object = value as Record<string, unknown>;
  if (Array.isArray(object.events)) for (const event of object.events) {
    if (event && typeof event === 'object' && 'id' in event) ids.add(String((event as { id: unknown }).id));
  }
  for (const child of Object.values(object)) collectEventIds(child, ids);
}
function createCounters() {
  return { time_buffer: new Set<string>(), incomplete: new Set<string>(), delayed: new Set<string>(), invalid_date: new Set<string>(), cap: new Set<string>() };
}
type AuditRecord = {
  leagueSlug: string; eventId: string; matchDate: string;
  baselinePoisson: { homeWinProb: number; drawProb: number; awayWinProb: number; over25Prob: number; bttsYesProb: number };
  actualResult: { outcome: '1' | 'X' | '2'; totalGoals: number; btts: boolean };
};
type Scenario = { key: 'A' | 'B' | 'C'; label: string; bufferMs: number; homeHistoryLimit: number };
const scenarios: Scenario[] = [
  { key: 'A', label: 'Old code: 1h buffer + home cap 20 / away cap 1000', bufferMs: oneHour, homeHistoryLimit: 20 },
  { key: 'B', label: '6h buffer only + home cap 20 / away cap 1000', bufferMs: sixHours, homeHistoryLimit: 20 },
  { key: 'C', label: '6h buffer + home/away cap 1000', bufferMs: sixHours, homeHistoryLimit: 1000 },
];
async function runScenario(scenario: Scenario) {
  const records: AuditRecord[] = [], counters = createCounters();
  const failures: Array<{ league: string; error: string }> = [];
  for (const league of leagues) {
    invalidateFootballDataCache();
    try {
      const result = await runHistoricalWalkForwardBacktest(league, 120, {
        persist: false,
        audit: { priorBufferMs: scenario.bufferMs, homeHistoryLimit: scenario.homeHistoryLimit, excludedByReason: counters },
      });
      for (const record of result.previewRecords ?? []) if (record.actualResult && record.baselinePoisson) {
        records.push({
          leagueSlug: record.leagueSlug, eventId: record.eventId, matchDate: record.matchDate,
          baselinePoisson: record.baselinePoisson,
          actualResult: { outcome: record.actualResult.outcome, totalGoals: record.actualResult.totalGoals, btts: record.actualResult.btts },
        });
      }
      console.log('[SNAPSHOT_AUDIT_LEAGUE]', JSON.stringify({ scenario: scenario.key, league, evaluated: result.evaluatedFixtures }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ league, error: message });
      console.error('[SNAPSHOT_AUDIT_LEAGUE_FAILED]', JSON.stringify({ scenario: scenario.key, league, error: message }));
    }
  }
  return { scenario, records, counters: Object.fromEntries(Object.entries(counters).map(([reason, ids]) => [reason, ids.size])), failures };
}

// First pass captures the source responses. Its metrics are discarded.
await runScenario(scenarios[0]);
// Freeze all match summaries referenced by captured schedules, including matches
// that become part of the prior-five set only under a different cutoff.
const summaryRequests = new Set<string>();
for (const [url, saved] of snapshot) {
  const leagueMatch = url.match(/\/sports\/soccer\/([^/]+)\//);
  if (!leagueMatch) continue;
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(saved.bodyBase64, 'base64').toString('utf8')); } catch { continue; }
  const ids = new Set<string>(); collectEventIds(parsed, ids);
  for (const id of ids) summaryRequests.add('https://site.api.espn.com/apis/site/v2/sports/soccer/' + leagueMatch[1] + '/summary?event=' + encodeURIComponent(id));
}
for (const url of summaryRequests) if (!snapshot.has(url)) await globalThis.fetch(url);
replayOnly = true;
const frozenAt = new Date().toISOString();
console.log('[SNAPSHOT_FROZEN]', JSON.stringify({ frozenAt, responseCount: snapshot.size, summaryRequestCount: summaryRequests.size }));

const results = [];
for (const scenario of scenarios) results.push(await runScenario(scenario));

function score(records: AuditRecord[]) {
  const eps = 1e-12, mean = (values: number[]) => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
  const b1:number[]=[], l1:number[]=[], bo:number[]=[], lo:number[]=[], bb:number[]=[], lb:number[]=[];
  for (const r of records) {
    const p=r.baselinePoisson, h=p.homeWinProb/100, d=p.drawProb/100, a=p.awayWinProb/100, o=p.over25Prob/100, b=p.bttsYesProb/100;
    const yh=r.actualResult.outcome==='1'?1:0, yd=r.actualResult.outcome==='X'?1:0, ya=r.actualResult.outcome==='2'?1:0;
    const yo=r.actualResult.totalGoals>=3?1:0, yb=r.actualResult.btts?1:0;
    b1.push((h-yh)**2+(d-yd)**2+(a-ya)**2);
    l1.push(-Math.log(Math.max(eps,yh?h:yd?d:a)));
    bo.push((o-yo)**2); lo.push(-(yo?Math.log(Math.max(eps,o)):Math.log(Math.max(eps,1-o))));
    bb.push((b-yb)**2); lb.push(-(yb?Math.log(Math.max(eps,b)):Math.log(Math.max(eps,1-b))));
  }
  const round=(v:number|null)=>v===null?null:Number(v.toFixed(6));
  return { sampleCount:records.length, '1X2':{brier:round(mean(b1)),logLoss:round(mean(l1))}, 'Over 2.5':{brier:round(mean(bo)),logLoss:round(mean(lo))}, BTTS:{brier:round(mean(bb)),logLoss:round(mean(lb))} };
}
const idOf=(r:AuditRecord)=>r.leagueSlug+':'+r.eventId;
const maps=results.map(r=>new Map(r.records.map(record=>[idOf(record),record])));
const commonIds=[...maps[0].keys()].filter(id=>maps.every(m=>m.has(id)));
const chronological=commonIds.map(id=>maps[0].get(id)!).sort((a,b)=>a.matchDate.localeCompare(b.matchDate));
const split=Math.max(1,Math.floor(chronological.length*0.7));
const holdoutIds=new Set(chronological.slice(split).map(idOf));
const comparison=results.map((result,index)=>{
  const holdout=commonIds.filter(id=>holdoutIds.has(id)).map(id=>maps[index].get(id)!);
  return {scenario:result.scenario.key,description:result.scenario.label,exclusionsUniqueFixtureIds:result.counters,generatedRecords:result.records.length,commonHoldoutCount:holdout.length,metrics:score(holdout),failures:result.failures};
});
const output={
  frozenAt,snapshot:{responseCount:snapshot.size,summaryRequestCount:summaryRequests.size},
  commonFixtureCount:commonIds.length,
  chronologicalSplit:{trainingCount:split,holdoutCount:chronological.length-split,method:'same common fixture IDs, chronological 70/30'},
  comparisons:comparison,
  note:'Exclusion counts are unique ESPN event IDs excluded at least once per reason across all target fixtures. Metrics use identical common chronological holdout fixture IDs for A/B/C.',
};
await mkdir('artifacts',{recursive:true});
// Stream each response independently. The complete snapshot is too large for a
// single JSON.stringify call, which can exceed Node's maximum string length.
const snapshotPath = 'artifacts/backtest-asof-snapshot.json';
const snapshotStream = createWriteStream(snapshotPath, { encoding: 'utf8' });
snapshotStream.write('{"frozenAt":' + JSON.stringify(frozenAt) + ',"responses":{');
let firstSnapshotEntry = true;
for (const [url, saved] of snapshot) {
  const chunk = (firstSnapshotEntry ? '' : ',') + JSON.stringify(url) + ':' + JSON.stringify(saved);
  firstSnapshotEntry = false;
  if (!snapshotStream.write(chunk)) await once(snapshotStream, 'drain');
}
snapshotStream.end('}}');
await once(snapshotStream, 'finish');
await writeFile('artifacts/backtest-asof-comparison.json',JSON.stringify(output,null,2));
console.log('[SNAPSHOT_AUDIT_RESULT]',JSON.stringify(output,null,2));
if(chronological.length<60||results.some(r=>r.failures.length>0)) throw new Error('Snapshot audit incomplete or underpowered: common fixtures='+chronological.length);
