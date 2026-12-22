import fs from 'node:fs/promises';

const input = JSON.parse(await fs.readFile('artifacts/espn-epl-full-current-season-audit.json', 'utf8'));
const matches = [...input.matches].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
const TARGET_TEST_MATCHES = 1000;
const targets = [
  { key: 'corners', field: 'corners', threshold: 9.5, market: 'Over 9.5 corners' },
  { key: 'yellowCards', field: 'yellowCards', threshold: 3.5, market: 'Over 3.5 yellow cards' },
];
const rawCornerAudit = JSON.parse(await fs.readFile('artifacts/epl-corners-raw-alias-audit.json', 'utf8'));
const suspiciousUnpopulatedBoxscoreEventIds = new Set(rawCornerAudit.suspiciousRecords
  .filter(row => row.sides.home.woncorners === 0 && row.sides.away.woncorners === 0
    && row.sides.home.nonCornerDisplayAllZeroOrMissing && row.sides.away.nonCornerDisplayAllZeroOrMissing)
  .map(row => String(row.eventId)));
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
  ensure(history, match.homeTeamId).push({ venue: 'home', for: home, against: away });
  ensure(history, match.awayTeamId).push({ venue: 'away', for: away, against: home });
}
function simulate(seasonMatches, target, prior, recentWeight, start, end) {
  const history = new Map(), records = [];
  for (let index = 0; index < end; index++) {
    const match = seasonMatches[index], stats = match.fields[target.field];
    const suspiciousUnpopulatedBoxscore = suspiciousUnpopulatedBoxscoreEventIds.has(String(match.eventId));
    if (index >= start && stats?.complete && !suspiciousUnpopulatedBoxscore) {
      const prediction = predict(history, match.homeTeamId, match.awayTeamId, prior, recentWeight);
      if (prediction) records.push({ match, actual: stats.home + stats.away, prediction });
    }
    if (stats?.complete && !suspiciousUnpopulatedBoxscore) addToHistory(history, match, target.field);
  }
  return records;
}
function mae(records, key) {
  return records.length ? mean(records.map(row => Math.abs(row.actual - row.prediction[key]))) : Infinity;
}
function tune(seasonMatches, target, split) {
  const candidates = [];
  for (const prior of [0, 2, 4, 8, 12]) for (const recentWeight of [0, 0.25, 0.5, 0.75]) {
    const rows = simulate(seasonMatches, target, prior, recentWeight, 20, split);
    candidates.push({ prior, recentWeight, venueMae: mae(rows, 'venue'), blendedMae: mae(rows, 'blended') });
  }
  const bestVenue = [...candidates].sort((a, b) => a.venueMae - b.venueMae)[0];
  const bestBlend = [...candidates].sort((a, b) => a.blendedMae - b.blendedMae)[0];
  return { bestVenue, bestBlend };
}
function wilson(correct, n) {
  if (!n) return { lowerPct: null, upperPct: null };
  const z = 1.96, p = correct / n, denominator = 1 + z * z / n;
  const center = (p + z * z / (2 * n)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) / n) + (z * z / (4 * n * n))) / denominator;
  return { lowerPct: Number(((center - margin) * 100).toFixed(1)), upperPct: Number(((center + margin) * 100).toFixed(1)) };
}
function metrics(records, marketKey, engineKey) {
  const rows = records.map(row => row.markets[marketKey]);
  const errors = rows.map(row => row.actual - row.engines[engineKey].lambda);
  const outcomes = rows.map(row => row.actualOver);
  const probabilities = rows.map(row => row.engines[engineKey].probabilityOver);
  const correct = rows.filter(row => row.engines[engineKey].correct).length;
  return {
    n: rows.length,
    accuracy: Number((correct / rows.length * 100).toFixed(1)),
    correct,
    accuracy95CI: wilson(correct, rows.length),
    mae: Number(mean(errors.map(Math.abs)).toFixed(3)),
    rmse: Number(Math.sqrt(mean(errors.map(error => error ** 2))).toFixed(3)),
    brier: Number(mean(probabilities.map((p, i) => (p - outcomes[i]) ** 2)).toFixed(4)),
    logLoss: Number(mean(probabilities.map((p, i) => logLoss(p, outcomes[i]))).toFixed(4)),
    actualMean: Number(mean(rows.map(row => row.actual)).toFixed(3)),
    predictedMean: Number(mean(rows.map(row => row.engines[engineKey].lambda)).toFixed(3)),
    observedOverPct: Number((mean(outcomes) * 100).toFixed(1)),
    predictedOverPct: Number((mean(rows.map(row => row.engines[engineKey].predictedOver)) * 100).toFixed(1)),
    meanProbabilityOverPct: Number((mean(probabilities) * 100).toFixed(1)),
  };
}

const bySeason = new Map();
for (const match of matches) {
  if (!Number.isInteger(match.seasonYear) || !match.homeTeamId || !match.awayTeamId) continue;
  if (!bySeason.has(match.seasonYear)) bySeason.set(match.seasonYear, []);
  bySeason.get(match.seasonYear).push(match);
}
const fixtureResults = new Map();
const seasonRuns = [];
for (const [year, seasonMatches] of [...bySeason.entries()].sort((a, b) => a[0] - b[0])) {
  seasonMatches.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  if (seasonMatches.length < 40) continue;
  const split = Math.floor(seasonMatches.length * 0.7);
  if (split < 30 || seasonMatches.length - split < 20) continue;
  const row = { seasonYear: year, season: year + '-' + String(year + 1).slice(-2), matches: seasonMatches.length, trainingMatches: split, holdoutMatches: seasonMatches.length - split, qualityExcludedSuspiciousBoxscoreFixtures: seasonMatches.filter(match => suspiciousUnpopulatedBoxscoreEventIds.has(String(match.eventId))).length, markets: {} };
  for (const target of targets) {
    const { bestVenue, bestBlend } = tune(seasonMatches, target, split);
    const leagueRows = simulate(seasonMatches, target, 0, 0, split, seasonMatches.length);
    const venueRows = simulate(seasonMatches, target, bestVenue.prior, 0, split, seasonMatches.length);
    const blendRows = simulate(seasonMatches, target, bestBlend.prior, bestBlend.recentWeight, split, seasonMatches.length);
    const venueById = new Map(venueRows.map(item => [item.match.eventId, item]));
    const blendById = new Map(blendRows.map(item => [item.match.eventId, item]));
    for (const item of leagueRows) {
      const venue = venueById.get(item.match.eventId), blend = blendById.get(item.match.eventId);
      if (!venue || !blend) continue;
      const actualOver = item.actual > target.threshold ? 1 : 0;
      const engines = {
        A: { lambda: item.prediction.league },
        B: { lambda: venue.prediction.venue },
        C: { lambda: blend.prediction.blended },
      };
      for (const engine of Object.values(engines)) {
        engine.probabilityOver = poissonOver(engine.lambda, target.threshold);
        engine.predictedOver = engine.probabilityOver >= 0.5 ? 1 : 0;
        engine.correct = engine.predictedOver === actualOver;
      }
      const marketRow = {
        actual: item.actual,
        actualOver,
        threshold: target.threshold,
        engines,
      };
      if (!fixtureResults.has(item.match.eventId)) fixtureResults.set(item.match.eventId, {
        eventId: item.match.eventId,
        date: item.match.date,
        season: row.season,
        homeTeam: item.match.homeTeam,
        awayTeam: item.match.awayTeam,
        markets: {},
      });
      fixtureResults.get(item.match.eventId).markets[target.key] = marketRow;
    }
    row.markets[target.key] = {
      trainingSelection: {
        engineB: { prior: bestVenue.prior, trainingMAE: Number(bestVenue.venueMae.toFixed(3)) },
        engineC: { prior: bestBlend.prior, recentWeight: bestBlend.recentWeight, trainingMAE: Number(bestBlend.blendedMae.toFixed(3)) },
      },
      holdoutRows: leagueRows.length,
    };
  }
  seasonRuns.push(row);
}

const common = [...fixtureResults.values()]
  .filter(row => targets.every(target => row.markets[target.key]))
  .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
if (common.length < TARGET_TEST_MATCHES) {
  throw new Error('Only ' + common.length + ' common out-of-sample fixtures with both complete markets are available; ' + TARGET_TEST_MATCHES + ' required. No missing values were converted to zero.');
}
const testRecords = common.slice(-TARGET_TEST_MATCHES);
const results = [];
for (const target of targets) {
  for (const engine of ['A', 'B', 'C']) results.push({
    market: target.market,
    engine,
    metrics: metrics(testRecords, target.key, engine),
  });
}
const output = {
  source: 'ESPN public API only',
  league: 'eng.1',
  targetTestMatches: TARGET_TEST_MATCHES,
  actualTestMatches: testRecords.length,
  selection: 'Latest 1,000 chronological common holdout fixtures with complete corners and yellow-card labels',
  seasonIsolation: 'Team history resets at each EPL season boundary; no prior-season team profile is carried into a new season.',
  temporalMethod: 'Within each season, first 70% is the training/tuning segment and final 30% is walk-forward holdout. Each prediction uses only completed fixtures strictly before kickoff. Holdout results update the same-season history only after their own kickoff.',
  accuracyDefinition: 'Binary accuracy: predict Over when Poisson P(Over) >= 0.50, otherwise Under. This threshold is fixed before evaluation.',
  safeguards: [
    'ESPN public API only; no paid data',
    'No odds or implied odds',
    'Missing statistics remain null and are excluded, never zero',
    'High-confidence suspicious unpopulated ESPN boxscore fixtures are excluded from both model history and evaluation for both markets',
    'Same exact 1,000 fixtures for all engines and both markets',
    'Hyperparameters are selected only on each season training segment',
    'No team history crosses season boundaries',
    'Row-level prediction, probability, binary class, actual and correctness are saved',
    'Original production Poisson code and production paths are untouched',
  ],
  availableCommonHoldoutBeforeSelection: common.length,
  seasonRuns,
  results,
  records: testRecords.map(row => ({
    ...row,
    markets: {
      corners: row.markets.corners,
      yellowCards: row.markets.yellowCards,
    },
  })),
  caution: 'Historical out-of-sample results do not guarantee future performance. Accuracy is reported alongside MAE, RMSE, Brier and Log Loss.',
};
const lines = [
  '# EPL corners and yellow-cards: 1,000-match chronological test',
  '',
  'Test fixtures: ' + output.actualTestMatches,
  'Common eligible holdout fixtures before selection: ' + output.availableCommonHoldoutBeforeSelection,
  'Selection: ' + output.selection,
  'Accuracy definition: ' + output.accuracyDefinition,
  'Season isolation: ' + output.seasonIsolation,
  '',
  '| Market | Engine | Correct | Accuracy | 95% Wilson CI | MAE | RMSE | Brier | Log Loss |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|',
];
for (const result of results) {
  const m = result.metrics;
  lines.push('| ' + result.market + ' | ' + result.engine + ' | ' + m.correct + '/' + m.n + ' | ' + m.accuracy + '% | ' + m.accuracy95CI.lowerPct + '%-' + m.accuracy95CI.upperPct + '% | ' + m.mae + ' | ' + m.rmse + ' | ' + m.brier + ' | ' + m.logLoss + ' |');
}
lines.push('', '## Per-season training and holdout', '| Season | Matches | Training | Holdout | Suspicious boxscores excluded | Corners B prior | Corners C prior/weight | Cards B prior | Cards C prior/weight |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const row of seasonRuns) {
  const c = row.markets.corners.trainingSelection, y = row.markets.yellowCards.trainingSelection;
  lines.push('| ' + row.season + ' | ' + row.matches + ' | ' + row.trainingMatches + ' | ' + row.holdoutMatches + ' | ' + row.qualityExcludedSuspiciousBoxscoreFixtures + ' | ' + c.engineB.prior + ' | ' + c.engineC.prior + '/' + c.engineC.recentWeight + ' | ' + y.engineB.prior + ' | ' + y.engineC.prior + '/' + y.engineC.recentWeight + ' |');
}
lines.push('', '**Caution:** ' + output.caution, '', 'No production engine or Poisson code is changed.');
await fs.writeFile('artifacts/epl-corners-cards-engine-comparison.json', JSON.stringify(output, null, 2));
await fs.writeFile('artifacts/epl-corners-cards-engine-comparison.md', lines.join('\n'));
await fs.writeFile('artifacts/epl-corners-cards-engine-prediction-records.json', JSON.stringify(output.records, null, 2));
console.log(lines.join('\n'));
