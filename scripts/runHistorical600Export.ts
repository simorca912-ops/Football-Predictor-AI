import { mkdir, writeFile } from 'node:fs/promises';
import { startHistorical600Export, getHistorical600Export, getHistorical600ExportResult } from '../server/historical600Export.ts';

const outputDir = 'artifacts';
const job = startHistorical600Export();
console.log('[historical-600] started', { id: job.id, totalLeagues: job.totalLeagues });
const deadline = Date.now() + 5 * 60 * 60 * 1000;

while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const current = getHistorical600Export(job.id);
  if (!current) throw new Error('Export job state disappeared before completion.');
  console.log('[historical-600] progress', JSON.stringify({
    status: current.status,
    currentLeague: current.currentLeague,
    completedLeagues: current.completedLeagues,
    totalLeagues: current.totalLeagues,
    candidateMatches: current.candidateMatches,
    confirmedMatches: current.confirmedMatches,
    excludedMatches: current.excludedMatches,
    leagueErrors: current.leagueErrors.length,
  }));
  if (current.status === 'running') continue;
  if (current.status === 'error') throw new Error(current.error || 'Historical export failed.');
  const result = getHistorical600ExportResult(job.id);
  if (!result) throw new Error('Export finished without a result payload.');
  await mkdir(outputDir, { recursive: true });
  if (current.status === 'ready') {
    await writeFile(`${outputDir}/espn-historical-600-walk-forward.json`, JSON.stringify(result, null, 2));
    console.log('[historical-600] READY: exactly 600 matches exported.');
    process.exit(0);
  }
  await writeFile(`${outputDir}/espn-historical-export-insufficient-data.json`, JSON.stringify(result, null, 2));
  console.error('[historical-600] INSUFFICIENT_DATA; no 600-match file will be claimed.');
  process.exit(2);
}
throw new Error('Historical export exceeded the five-hour execution deadline.');
