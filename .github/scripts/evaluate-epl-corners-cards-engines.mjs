import fs from 'node:fs/promises';

const input = JSON.parse(await fs.readFile('artifacts/espn-epl-full-current-season-audit.json', 'utf8'));
const matches = [...input.matches].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
const split = Math.floor(matches.length * 0.7);
const targets = [
  { key: 'corners', field: 'corners', threshold: 9.5, market: 'Over 9.5 corners' },
  { key: 'yellowCards', field: 'yellowCards', threshold: 3.5, market: 'Over 3.5 yellow cards' },
];
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const ensure = (map, key) => { if (!map.has(key)) map.set(key, []); return map.get(key); };

function poissonOver(lambda, threshold) {
  if (!(lambda > 0)) return 0;
  let term = Math.exp(-lambda), cdf = term;
  for (let k = 1; k <= Math.floor(threshold); k++) { term *= lambda / k; cdf += term; }
  return Math.max(0, Math.min(1, 1 - cdf));
}
function logLoss(probability, actual) {
  const p = Math.max(1e-9, Math.min(1 - 1e-9, probability));
  return -(actual ? Math.log(p) : Math.log(1 - p));
}
function predict(history, homeTeam, awayTeam, prior, recentWeight) {
  const homeRows = history.get(homeTeam) ?? [];
  const awayRows = history.get(awayTeam) ?? [];
  const homeVenue = homeRows.filter(row => row.venue === 'home');
  const awayVenue = awayRows.filter(row => row.venue === 'away');
  const homeForLeague = [], homeAgainstLeague = [], awayForLeague = [], awayAgainstLeague = [], leagueTotals = [];
  for (const rows of history.values()) for (const row of rows) {
    leagueTotals.push(row.for + row.against);
    if (row.venue === 'home') { homeForLeague.push(row.for); homeAgainstLeague.push(row.against); }
    else { awayForLeague.push(row.for); awayAgainstLeague.push(row.against); }
  }
  const league = mean(leagueTotals);
  if (league === null) return null;
  const shrink = (values, base) => values.length
    ? (values.reduce((sum, value) => sum + value, 0) + prior * base) / (values.length + prior)
    : base;
  const homeFor = shrink(homeVenue.map(row => row.for), mean(homeForLeague) ?? league / 2);
  const awayAgainst = shrink(awayVenue.map(row => row.against), mean(homeAgainstLeague) ?? league / 2);
  const awayFor = shrink(awayVenue.map(row => row.for), mean(awayForLeague) ?? league / 2);
  const homeAgainst = shrink(homeVenue.map(row => row.against), mean(awayAgainstLeague) ?? league / 2);
  const venueTotal = (homeFor + awayAgainst + awayFor + homeAgainst) / 2;
  const recent = (rows, key) => mean(rows.slice(-5).map(row => row[key]));
  const recentTotal = homeRows.length >= 3 && awayRows.length >= 3
    ? (recent(homeRows, 'for') + recent(awayRows, 'against')
      + recent(awayRows, 'for') + recent(homeRows, 'against')) / 2
    : venueTotal;
  return {
    league,
    venue: venueTotal,
    blended: (1 - recentWeight) * venueTotal + recentWeight * recentTotal,
  };
}
function addToHistory(history, match, field) {
  const home = match.fields[field].home, away = match.fields[field].away;
  ensure(history, match.homeTeam).push({ venue: 'home', for: home, against: away });
  ensure(history, match.awayTeam).push({ venue: 'away', for: away, against: home });
}
function simulate(target, prior, recentWeight, start, end) {
  const history = new Map(), records = [];
  for (let index = 0; index < end; index++) {
    const match = matches[index], stats = match.fields[target.field];
    if (index >= start && stats?.home !== null && stats?.away !== null) {
      const prediction = predict(history, match.homeTeam, match.awayTeam, prior, recentWeight);
      if (prediction) records.push({
        eventId: match.eventId, date: match.date,
        actual: stats.home + stats.away, prediction,
      });
    }
    if (stats?.home !== null && stats?.away !== null) addToHistory(history, match, target.field);
  }
  return records;
}
function score(records, key, threshold) {
  if (!records.length) return { n: 0, mae: null, rmse: null, brier: null, logLoss: null, actualMean: null, predictedMean: null, overObservedPct: null, overPredictedPct: null };
  const errors = records.map(row => row.actual - row.prediction[key]);
  const probabilities = records.map(row => poissonOver(row.prediction[key], threshold));
  const outcomes = records.map(row => row.actual > threshold ? 1 : 0);
  const brier = mean(probabilities.map((p, i) => (p - outcomes[i]) ** 2));
  return {
    n: records.length,
    mae: Number(mean(errors.map(Math.abs)).toFixed(3)),
    rmse: Number(Math.sqrt(mean(errors.map(error => error ** 2))).toFixed(3)),
    brier: Number(brier.toFixed(4)),
    logLoss: Number(mean(probabilities.map((p, i) => logLoss(p, outcomes[i]))).toFixed(4)),
    actualMean: Number(mean(records.map(row => row.actual)).toFixed(3)),
    predictedMean: Number(mean(records.map(row => row.prediction[key])).toFixed(3)),
    overObservedPct: Number((mean(outcomes) * 100).toFixed(1)),
    overPredictedPct: Number((mean(probabilities) * 100).toFixed(1)),
  };
}
function tune(target) {
  const candidates = [];
  for (const prior of [0, 2, 4, 8, 12]) for (const recentWeight of [0, 0.25, 0.5, 0.75]) {
    const records = simulate(target, prior, recentWeight, 20, split);
    candidates.push({
      prior, recentWeight,
      venue: score(records, 'venue', target.threshold),
      blended: score(records, 'blended', target.threshold),
    });
  }
  const bestVenue = [...candidates].sort((a, b) => a.venue.mae - b.venue.mae)[0];
  const bestBlend = [...candidates].sort((a, b) => a.blended.mae - b.blended.mae)[0];
  return { bestVenue, bestBlend };
}

if (matches.length < 80) throw new Error('Insufficient current-season sample: at least 80 completed EPL matches are required.');
if (matches.some(match => targets.some(target => !match.fields[target.field]?.complete))) {
  throw new Error('Incomplete corner/card rows detected. Missing values must not be treated as zero.');
}
const output = {
  source: 'ESPN public API only',
  league: 'eng.1',
  season: input.season,
  matchCount: matches.length,
  split: {
    method: 'chronological 70/30',
    trainingMatches: split,
    holdoutMatches: matches.length - split,
    holdoutStart: matches[split]?.date ?? null,
    holdoutEnd: matches.at(-1)?.date ?? null,
  },
  safeguards: [
    'Current EPL season only; no previous seasons, cups, friendlies, or internationals',
    'Each fixture prediction uses only matches completed strictly before its kickoff',
    'Team profiles update only after a fixture prediction',
    'No odds or implied odds',
    'Missing stats remain null and are excluded, never zero',
    'Hyperparameters selected on the chronological training segment; final metrics use the untouched last 30%',
  ],
  markets: [],
};
for (const target of targets) {
  const { bestVenue, bestBlend } = tune(target);
  const holdoutLeague = simulate(target, 0, 0, split, matches.length);
  const holdoutVenue = simulate(target, bestVenue.prior, 0, split, matches.length);
  const holdoutBlend = simulate(target, bestBlend.prior, bestBlend.recentWeight, split, matches.length);
  output.markets.push({
    market: target.market,
    threshold: target.threshold,
    trainingSelection: {
      engineB: { prior: bestVenue.prior, trainingMAE: bestVenue.venue.mae },
      engineC: { prior: bestBlend.prior, recentWeight: bestBlend.recentWeight, trainingMAE: bestBlend.blended.mae },
    },
    holdout: [
      { engine: 'A: League expanding baseline', parameters: 'Expanding league mean', metrics: score(holdoutLeague, 'league', target.threshold) },
      { engine: 'B: Home/away team profile', parameters: 'prior=' + bestVenue.prior, metrics: score(holdoutVenue, 'venue', target.threshold) },
      { engine: 'C: Team profile + recent form', parameters: 'prior=' + bestBlend.prior + ', recentWeight=' + bestBlend.recentWeight, metrics: score(holdoutBlend, 'blended', target.threshold) },
    ],
  });
}
output.warning = 'Small single-season holdout. Results are preliminary and cannot establish reliable high accuracy or justify production activation.';
const lines = [
  '# EPL corners and yellow-cards engine comparison',
  '',
  'Season: ' + input.season,
  'Matches: ' + matches.length,
  'Chronological training: ' + split + '; untouched holdout: ' + (matches.length - split),
  'Holdout dates: ' + output.split.holdoutStart + ' to ' + output.split.holdoutEnd,
  '',
  '| Market | Engine | Parameters | N | MAE | RMSE | Brier | Log Loss | Actual mean | Predicted mean |',
  '|---|---|---|---:|---:|---:|---:|---:|---:|---:|',
];
for (const market of output.markets) for (const row of market.holdout) {
  const metric = row.metrics;
  lines.push('| ' + market.market + ' | ' + row.engine + ' | ' + row.parameters + ' | ' + metric.n + ' | ' + metric.mae + ' | ' + metric.rmse + ' | ' + metric.brier + ' | ' + metric.logLoss + ' | ' + metric.actualMean + ' | ' + metric.predictedMean + ' |');
}
lines.push('', '## Training selections');
for (const market of output.markets) lines.push(
  '- ' + market.market + ': B prior=' + market.trainingSelection.engineB.prior
  + '; C prior=' + market.trainingSelection.engineC.prior
  + ', recentWeight=' + market.trainingSelection.engineC.recentWeight + '.',
);
lines.push('', '**Caution:** ' + output.warning, '', 'No production engine or Poisson code is changed.');
await fs.writeFile('artifacts/epl-corners-cards-engine-comparison.json', JSON.stringify(output, null, 2));
await fs.writeFile('artifacts/epl-corners-cards-engine-comparison.md', lines.join('\n'));
console.log(lines.join('\n'));
