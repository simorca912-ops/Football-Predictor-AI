import { mkdirSync, writeFileSync } from 'node:fs';
import {
  getHistorical600Export,
  getHistorical600ExportResult,
  startHistorical600Export,
} from '../server/historical600Export.ts';

const target = Number.parseInt(process.env.HISTORICAL_TARGET_MATCHES ?? '1000', 10);
const perLeague = Number.parseInt(process.env.HISTORICAL_PER_LEAGUE_LIMIT ?? '40', 10);
if (!Number.isSafeInteger(target) || target < 600 || !Number.isSafeInteger(perLeague) || perLeague < 20) {
  throw new Error('Invalid research export limits.');
}

const initial = startHistorical600Export();
const deadline = Date.now() + 25 * 60 * 1000;
while (Date.now() < deadline) {
  const job = getHistorical600Export(initial.id);
  if (!job) throw new Error('Historical export job disappeared before completion.');
  console.log(JSON.stringify({
    status: job.status,
    completedLeagues: job.completedLeagues,
    totalLeagues: job.totalLeagues,
    candidateMatches: job.candidateMatches,
    confirmedMatches: job.confirmedMatches,
    currentLeague: job.currentLeague,
  }));
  if (job.status === 'error') throw new Error(job.error ?? 'Historical export failed.');
  if (job.status === 'ready' || job.status === 'insufficient_data') {
    const result = getHistorical600ExportResult(initial.id);
    if (!result) throw new Error('Completed export did not provide a result payload.');
    mkdirSync('artifacts', { recursive: true });
    writeFileSync('artifacts/espn-historical-1000-walk-forward.json', JSON.stringify(result, null, 2));
    const metadata = result.metadata as Record<string, unknown> | undefined;
    console.log('[HISTORICAL_1000_EXPORT_RESULT]', JSON.stringify({
      status: job.status,
      targetMatches: metadata?.targetMatches,
      confirmedMatches: metadata?.confirmedMatches,
      datasetSha256: metadata?.datasetSha256,
      source: metadata?.source,
      predictionCutoffHours: metadata?.predictionCutoffHours,
    }));
    process.exitCode = job.status === 'ready' ? 0 : 0;
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 1500));
}
if (!process.exitCode && !getHistorical600ExportResult(initial.id)) {
  throw new Error('Timed out waiting for historical export to finish.');
}
