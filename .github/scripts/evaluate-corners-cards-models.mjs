import fs from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const CURRENT_YEAR = new Date().getUTCFullYear();
const FIRST_YEAR = CURRENT_YEAR - 4;
const MAX_MATCHES_PER_LEAGUE = 60;
const CONCURRENCY = 8;
const CORNER_LINES = [7.5, 8.5, 9.5, 10.5, 11.5, 12.5];
const CARD_LINES = [1.5, 2.5, 3.5, 4.5, 5.5, 6.5];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'FootballPredictorAI-CornersCardsResearch/1.0' },
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(500 * (attempt + 1));
    }
  }
  throw lastError;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      try { out[i] = await fn(items[i], i); }
      catch (error) { out[i] = { error: String(error) }; }
    }
  }));
  return out;
}

function readStat(stats, accepted) {
  for (const stat of stats || []) {
    const name = String(stat?.name || '').toLowerCase();
    if (!accepted.includes(name)) continue;
    const raw = stat.value ?? stat.displayValue;
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const value = Number(String(raw).replace('%', '').trim());
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

function teamName(competitor) {
  return competitor?.team?.displayName || competitor?.team?.name ||
    competitor?.displayName || competitor?.name || null;
}

function refereeInfo(event, summary) {
  const officials = summary?.header?.competitions?.[0]?.officials ||
    summary?.boxscore?.officials || event?.competitions?.[0]?.officials || [];
  const official = officials.find(item => {
    const role = String(item?.type?.text || item?.type?.name || item?.position || '').toLowerCase();
    return role.includes('referee') || role.includes('center');
  }) || officials[0];
  return official ? {
    id: official.id ? String(official.id) : null,
    name: official.fullName || official.displayName || official.name || null,
  } : { id: null, name: null };
}

async function collectLeague(league) {
  const eventsById = new Map();
  const errors = [];
  for (let year = CURRENT_YEAR; year >= FIRST_YEAR && eventsById.size < MAX_MATCHES_PER_LEAGUE; year--) {
    const url = SITE + '/' + league.slug + '/scoreboard?limit=1000&dates=' + year;
    try {
      const scoreboard = await getJson(url);
      for (const event of scoreboard.events || []) {
        const completed = event?.competitions?.[0]?.status?.type?.completed ?? event?.status?.type?.completed;
        if (completed && event.id) eventsById.set(String(event.id), event);
      }
    } catch (error) {
      errors.push({ year, error: String(error), url });
    }
  }
  const events = [...eventsById.values()]
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .slice(-MAX_MATCHES_PER_LEAGUE);

  const matches = await mapLimit(events, 6, async event => {
    const summary = await getJson(SITE + '/' + league.slug + '/summary?event=' + event.id);
    const competitors = event?.competitions?.[0]?.competitors || [];
    const home = competitors.find(team => team.homeAway === 'home');
    const away = competitors.find(team => team.homeAway === 'away');
    const boxes = summary?.boxscore?.teams || [];
    const homeBox = boxes.find(box => String(box?.team?.id) === String(home?.id));
    const awayBox = boxes.find(box => String(box?.team?.id) === String(away?.id));
    const homeStats = homeBox?.statistics || [];
    const awayStats = awayBox?.statistics || [];
    const homeCorners = readStat(homeStats, ['totalcorners', 'woncorners']);
    const awayCorners = readStat(awayStats, ['totalcorners', 'woncorners']);
    const homeCards = readStat(homeStats, ['yellowcards']);
    const awayCards = readStat(awayStats, ['yellowcards']);
    const referee = refereeInfo(event, summary);
    return {
      leagueSlug: league.slug,
      leagueName: league.name,
      eventId: String(event.id),
      date: event.date,
      homeTeamId: String(home?.id || ''),
      awayTeamId: String(away?.id || ''),
      homeTeam: teamName(home),
      awayTeam: teamName(away),
      homeCorners,
      awayCorners,
      homeYellowCards: homeCards,
      awayYellowCards: awayCards,
      refereeId: referee.id,
      refereeName: referee.name,
      cornersComplete: homeCorners !== null && awayCorners !== null,
      cardsComplete: homeCards !== null && awayCards !== null,
    };
  });

  return {
    slug: league.slug,
    name: league.name,
    matches: matches.filter(match => match && !match.error),
    summaryFailures: matches.filter(match => match?.error).length,
    scheduleErrors: errors,
  };
}

function buildTeamFactors(train, fieldHome, fieldAway, weighted) {
  const rawLeagueHome = train.reduce((sum, m) => sum + m[fieldHome], 0) / train.length;
  const rawLeagueAway = train.reduce((sum, m) => sum + m[fieldAway], 0) / train.length;
  // ESPN can report complete numeric zeroes for a whole small competition. Keep rates finite.
  const leagueHome = Math.max(0.05, rawLeagueHome);
  const leagueAway = Math.max(0.05, rawLeagueAway);
  const teams = new Map();
  const decay = 0.90;
  const get = id => {
    if (!teams.has(id)) teams.set(id, {
      homeFor: 0, homeAgainst: 0, homeN: 0,
      awayFor: 0, awayAgainst: 0, awayN: 0,
    });
    return teams.get(id);
  };
  train.forEach((m, index) => {
    const weight = weighted ? Math.pow(decay, train.length - 1 - index) : 1;
    const h = get(m.homeTeamId);
    h.homeFor += m[fieldHome] * weight;
    h.homeAgainst += m[fieldAway] * weight;
    h.homeN += weight;
    const a = get(m.awayTeamId);
    a.awayFor += m[fieldAway] * weight;
    a.awayAgainst += m[fieldHome] * weight;
    a.awayN += weight;
  });
  const prior = 5;
  const factors = new Map();
  for (const [id, t] of teams) {
    const homeN = t.homeN + prior;
    const awayN = t.awayN + prior;
    factors.set(id, {
      homeAttack: ((t.homeFor + prior * leagueHome) / homeN) / leagueHome,
      homeDefense: ((t.homeAgainst + prior * leagueAway) / homeN) / leagueAway,
      awayAttack: ((t.awayFor + prior * leagueAway) / awayN) / leagueAway,
      awayDefense: ((t.awayAgainst + prior * leagueHome) / awayN) / leagueHome,
    });
  }
  return { leagueHome, leagueAway, leagueTotal: leagueHome + leagueAway, factors };
}

function expectedTotal(match, model) {
  const home = model.factors.get(match.homeTeamId) || {};
  const away = model.factors.get(match.awayTeamId) || {};
  const homeAttack = home.homeAttack ?? 1;
  const homeDefense = home.homeDefense ?? 1;
  const awayAttack = away.awayAttack ?? 1;
  const awayDefense = away.awayDefense ?? 1;
  const lambdaHome = model.leagueHome * homeAttack * awayDefense;
  const lambdaAway = model.leagueAway * awayAttack * homeDefense;
  const total = lambdaHome + lambdaAway;
  return Number.isFinite(total) ? Math.max(0.05, total) : model.leagueTotal;
}

function estimateAlpha(train, model, fieldHome, fieldAway) {
  let total = 0;
  for (const match of train) {
    const y = match[fieldHome] + match[fieldAway];
    const mu = expectedTotal(match, model);
    if (!Number.isFinite(y) || !Number.isFinite(mu) || mu <= 0) continue;
    total += ((y - mu) * (y - mu) - mu) / (mu * mu);
  }
  const alpha = total / train.length;
  return Number.isFinite(alpha) ? Math.max(0.01, Math.min(2, alpha)) : 0.01;
}

function buildRefereeFactors(train, leagueMean) {
  const refs = new Map();
  for (const match of train) {
    if (!match.refereeId) continue;
    const y = match.homeYellowCards + match.awayYellowCards;
    const current = refs.get(match.refereeId) || { sum: 0, n: 0 };
    current.sum += y;
    current.n += 1;
    refs.set(match.refereeId, current);
  }
  const factors = new Map();
  for (const [id, value] of refs) {
    const shrunk = (value.sum + 8 * leagueMean) / (value.n + 8);
    factors.set(id, Math.max(0.75, Math.min(1.25, shrunk / leagueMean)));
  }
  return factors;
}

function poissonOver(mu, line) {
  if (!Number.isFinite(mu) || mu < 0) return 0;
  const cutoff = Math.floor(line);
  let p = Math.exp(-mu);
  let cdf = p;
  for (let k = 1; k <= cutoff; k++) {
    p *= mu / k;
    cdf += p;
  }
  return Math.max(0, Math.min(1, 1 - cdf));
}

function negativeBinomialOver(mu, alpha, line) {
  if (!Number.isFinite(mu) || mu < 0) return 0;
  if (!Number.isFinite(alpha) || !alpha || alpha < 0.0001) return poissonOver(mu, line);
  const cutoff = Math.floor(line);
  const r = 1 / alpha;
  const pSuccess = 1 / (1 + alpha * mu);
  let probability = Math.pow(pSuccess, r);
  let cdf = probability;
  for (let k = 0; k < cutoff; k++) {
    probability *= ((k + r) / (k + 1)) * (1 - pSuccess);
    cdf += probability;
  }
  return Math.max(0, Math.min(1, 1 - cdf));
}

function summarizePredictions(rows, lines, distribution) {
  if (!rows.length) return { testMatches: 0, meanBias: null, mae: null, within1Pct: null, within2Pct: null, lines: [] };
  const errors = rows.map(row => row.prediction - row.actual);
  const meanBias = errors.reduce((a, b) => a + b, 0) / errors.length;
  const mae = errors.reduce((a, b) => a + Math.abs(b), 0) / errors.length;
  const meanActual = rows.reduce((sum, row) => sum + row.actual, 0) / rows.length;
  const meanPredicted = rows.reduce((sum, row) => sum + row.prediction, 0) / rows.length;
  const within1 = errors.filter(value => Math.abs(value) <= 1).length / rows.length * 100;
  const within2 = errors.filter(value => Math.abs(value) <= 2).length / rows.length * 100;
  return {
    testMatches: rows.length,
    meanBias: Number(meanBias.toFixed(3)),
    meanActual: Number(meanActual.toFixed(3)),
    meanPredicted: Number(meanPredicted.toFixed(3)),
    direction: meanBias > 0.05 ? 'overpredicts' : meanBias < -0.05 ? 'underpredicts' : 'near-neutral',
    mae: Number(mae.toFixed(3)),
    within1Pct: Number(within1.toFixed(1)),
    within2Pct: Number(within2.toFixed(1)),
    lines: lines.map(line => {
      let correct = 0;
      let brier = 0;
      let actualOvers = 0;
      let predictedOvers = 0;
      for (const row of rows) {
        const pOver = distribution === negativeBinomialOver
          ? distribution(row.prediction, row.alpha || 0, line)
          : distribution(row.prediction, line);
        const actualOver = row.actual > line ? 1 : 0;
        const predictedOver = pOver > 0.5 ? 1 : 0;
        actualOvers += actualOver;
        predictedOvers += predictedOver;
        if (predictedOver === actualOver) correct++;
        brier += (pOver - actualOver) * (pOver - actualOver);
      }
      return {
        line,
        actualOverPct: Number((actualOvers / rows.length * 100).toFixed(1)),
        predictedOverPct: Number((predictedOvers / rows.length * 100).toFixed(1)),
        overUnderAccuracyPct: Number((correct / rows.length * 100).toFixed(1)),
        brier: Number((brier / rows.length).toFixed(4)),
      };
    }),
  };
}

function evaluateMetric(leagueData, fieldHome, fieldAway, lines, metric) {
  const rowsByModel = {
    poisson: [],
    negativeBinomial: [],
    recentForm: [],
    leagueAverage: [],
  };
  let trainCount = 0;
  let usableLeagueCount = 0;
  let testCount = 0;
  let refAvailable = 0;

  for (const league of leagueData) {
    const ordered = league.matches
      .filter(m => m[fieldHome] !== null && m[fieldAway] !== null && m.homeTeamId && m.awayTeamId)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    if (ordered.length < 12) continue;
    const split = Math.floor(ordered.length * 0.70);
    const train = ordered.slice(0, split);
    const test = ordered.slice(split);
    if (train.length < 8 || !test.length) continue;
    usableLeagueCount++;
    trainCount += train.length;
    testCount += test.length;

    const poissonModel = buildTeamFactors(train, fieldHome, fieldAway, false);
    const formModel = buildTeamFactors(train, fieldHome, fieldAway, true);
    const alpha = estimateAlpha(train, poissonModel, fieldHome, fieldAway);
    const refFactors = metric === 'cards' ? buildRefereeFactors(train, poissonModel.leagueTotal) : new Map();

    for (const match of test) {
      const actual = match[fieldHome] + match[fieldAway];
      const poissonMu = expectedTotal(match, poissonModel);
      const formMu = expectedTotal(match, formModel);
      const refFactor = metric === 'cards' && match.refereeId ? (refFactors.get(match.refereeId) || 1) : 1;
      if (metric === 'cards' && match.refereeId) refAvailable++;
      const nbMu = Math.max(0.05, poissonMu * refFactor);
      rowsByModel.poisson.push({ prediction: poissonMu, actual, alpha: 0 });
      rowsByModel.negativeBinomial.push({ prediction: nbMu, actual, alpha });
      rowsByModel.recentForm.push({ prediction: formMu, actual, alpha: 0 });
      rowsByModel.leagueAverage.push({ prediction: poissonModel.leagueTotal, actual, alpha: 0 });
    }
  }

  const results = {
    metric,
    trainingMatches: trainCount,
    testMatches: testCount,
    leaguesEvaluated: usableLeagueCount,
    refereePresentInTestMatches: metric === 'cards' ? refAvailable : null,
    lines,
    models: {},
  };
  for (const [name, rows] of Object.entries(rowsByModel)) {
    const distribution = name === 'negativeBinomial' ? negativeBinomialOver : poissonOver;
    results.models[name] = summarizePredictions(rows, lines, distribution);
  }

  const ranking = Object.entries(results.models)
    .filter(([, value]) => value.testMatches > 0 && value.lines.length > 0 && value.lines.every(line => Number.isFinite(line.brier)))
    .map(([name, value]) => ({
      name,
      meanBrier: value.lines.reduce((sum, line) => sum + line.brier, 0) / value.lines.length,
      meanAccuracy: value.lines.reduce((sum, line) => sum + line.overUnderAccuracyPct, 0) / value.lines.length,
      mae: value.mae,
    }))
    .sort((a, b) => a.meanBrier - b.meanBrier || b.meanAccuracy - a.meanAccuracy);
  results.ranking = ranking.map((item, index) => ({ rank: index + 1, ...item }));
  results.winner = ranking[0]?.name || null;
  return results;
}

const coverage = JSON.parse(await fs.readFile('artifacts/espn-corners-cards-coverage.json', 'utf8'));
const eligible = (coverage.leagues || [])
  .filter(league => league.eligibleForLaterExperiment)
  .map(league => ({ slug: league.slug, name: league.leagueName }));

const collected = await mapLimit(eligible, CONCURRENCY, league => collectLeague(league));
const leagueData = collected.filter(item => item && !item.error);
const fetchErrors = collected.filter(item => item?.error);
const allMatches = leagueData.reduce((sum, league) => sum + league.matches.length, 0);
const completeCorners = leagueData.reduce((sum, league) => sum + league.matches.filter(m => m.cornersComplete).length, 0);
const completeCards = leagueData.reduce((sum, league) => sum + league.matches.filter(m => m.cardsComplete).length, 0);

const corners = evaluateMetric(leagueData, 'homeCorners', 'awayCorners', CORNER_LINES, 'corners');
const cards = evaluateMetric(leagueData, 'homeYellowCards', 'awayYellowCards', CARD_LINES, 'cards');
const report = {
  source: 'ESPN public soccer API only; no paid data sources',
  generatedAt: new Date().toISOString(),
  coverageDiagnosticRun: '50952757498',
  eligibleLeagueCount: eligible.length,
  leaguesCollected: leagueData.length,
  collectionFailures: fetchErrors.length,
  matchSummaryFetchFailures: leagueData.reduce((sum, league) => sum + league.summaryFailures, 0),
  scheduleErrors: leagueData.reduce((sum, league) => sum + league.scheduleErrors.length, 0),
  maxMatchesPerLeague: MAX_MATCHES_PER_LEAGUE,
  yearsQueried: [FIRST_YEAR, CURRENT_YEAR],
  collectedMatches: allMatches,
  completeCornerMatches: completeCorners,
  completeCardMatches: completeCards,
  split: 'Within each eligible league, chronological 70% earliest matches for training and 30% latest matches for test. No random split. All engines use the identical held-out matches for each metric.',
  modelDefinitions: {
    poisson: 'League-specific Poisson expected total. Home/away team attack and defensive-concession multipliers are estimated only from the training portion, with shrinkage toward league home/away means.',
    negativeBinomial: 'Same training-only team attack/defense mean as Poisson, with overdispersion alpha estimated from training residuals. Yellow-card expectation additionally uses a shrunk referee factor when a referee is present in both training estimates and the test event; otherwise neutral factor 1.',
    recentForm: 'Same home/away team model, but training observations are weighted exponentially by recency (0.90 decay per older match).',
    leagueAverage: 'Training-only league home mean plus away mean, held constant for all test matches in that league.',
  },
  lines: { corners: CORNER_LINES, cards: CARD_LINES },
  corners,
  cards,
  collectionErrors: fetchErrors,
  leagueCollection: leagueData.map(league => ({
    slug: league.slug,
    name: league.name,
    collectedMatches: league.matches.length,
    completeCorners: league.matches.filter(m => m.cornersComplete).length,
    completeCards: league.matches.filter(m => m.cardsComplete).length,
    summaryFailures: league.summaryFailures,
    scheduleErrors: league.scheduleErrors,
  })),
};

await fs.writeFile('artifacts/espn-corners-cards-model-evaluation.json', JSON.stringify(report, null, 2));
const fmt = value => value === null || value === undefined ? 'n/a' : String(value);
const lines = [
  '# ESPN Corners and Yellow Cards: Chronological Model Evaluation',
  '',
  'Source: ESPN public API only.',
  'Eligible leagues: ' + eligible.length + ' (coverage >=90% for both metrics in the preceding 20-match audit).',
  'Collected matches: ' + allMatches + '; complete corners: ' + completeCorners + '; complete cards: ' + completeCards + '.',
  'Collection failures: ' + fetchErrors.length + '; summary failures: ' + report.matchSummaryFetchFailures + '.',
  'Split: chronological 70% training / 30% testing separately within each league.',
  'All models use identical held-out matches within each metric. Missing stats are excluded, never treated as zero.',
  '',
  '## Corners',
  'Training: ' + corners.trainingMatches + '; test: ' + corners.testMatches + '; leagues: ' + corners.leaguesEvaluated + '.',
  '',
  '| Model | Mean predicted | Mean actual | Mean bias | Direction | MAE | Within ±1 | Within ±2 | Mean Brier | Mean O/U accuracy |',
  '|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|',
  ...Object.entries(corners.models).map(([name, m]) => {
    const meanBrier = m.lines.reduce((s, x) => s + x.brier, 0) / (m.lines.length || 1);
    const meanAccuracy = m.lines.reduce((s, x) => s + x.overUnderAccuracyPct, 0) / (m.lines.length || 1);
    return '| ' + name + ' | ' + fmt(m.meanPredicted) + ' | ' + fmt(m.meanActual) + ' | ' + fmt(m.meanBias) + ' | ' + fmt(m.direction) + ' | ' + fmt(m.mae) + ' | ' + fmt(m.within1Pct) + '% | ' + fmt(m.within2Pct) + '% | ' + meanBrier.toFixed(4) + ' | ' + meanAccuracy.toFixed(1) + '% |';
  }),
  '',
  '### Corners Over/Under by line',
  '| Model | ' + CORNER_LINES.map(x => 'O/U ' + x + ' acc (actual over / predicted over)') .join(' | ') + ' |',
  '|---|' + CORNER_LINES.map(() => '---:').join('|') + '|',
  ...Object.entries(corners.models).map(([name, m]) => '| ' + name + ' | ' + m.lines.map(x => x.overUnderAccuracyPct + '% (' + x.actualOverPct + '/' + x.predictedOverPct + '; Brier ' + x.brier + ')').join(' | ') + ' |'),
  '',
  '## Yellow cards',
  'Training: ' + cards.trainingMatches + '; test: ' + cards.testMatches + '; leagues: ' + cards.leaguesEvaluated + '; test matches with referee identified: ' + cards.refereePresentInTestMatches + '.',
  '',
  '| Model | Mean predicted | Mean actual | Mean bias | Direction | MAE | Within ±1 | Within ±2 | Mean Brier | Mean O/U accuracy |',
  '|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|',
  ...Object.entries(cards.models).map(([name, m]) => {
    const meanBrier = m.lines.reduce((s, x) => s + x.brier, 0) / (m.lines.length || 1);
    const meanAccuracy = m.lines.reduce((s, x) => s + x.overUnderAccuracyPct, 0) / (m.lines.length || 1);
    return '| ' + name + ' | ' + fmt(m.meanPredicted) + ' | ' + fmt(m.meanActual) + ' | ' + fmt(m.meanBias) + ' | ' + fmt(m.direction) + ' | ' + fmt(m.mae) + ' | ' + fmt(m.within1Pct) + '% | ' + fmt(m.within2Pct) + '% | ' + meanBrier.toFixed(4) + ' | ' + meanAccuracy.toFixed(1) + '% |';
  }),
  '',
  '### Yellow cards Over/Under by line',
  '| Model | ' + CARD_LINES.map(x => 'O/U ' + x + ' acc (actual over / predicted over)') .join(' | ') + ' |',
  '|---|' + CARD_LINES.map(() => '---:').join('|') + '|',
  ...Object.entries(cards.models).map(([name, m]) => '| ' + name + ' | ' + m.lines.map(x => x.overUnderAccuracyPct + '% (' + x.actualOverPct + '/' + x.predictedOverPct + '; Brier ' + x.brier + ')').join(' | ') + ' |'),
  '',
  '## Ranking',
  'Corners winner by lowest mean Brier: ' + corners.winner + '.',
  'Cards winner by lowest mean Brier: ' + cards.winner + '.',
  '',
  '## Per-league collection',
  '| League | Collected | Complete corners | Complete cards | Summary failures |',
  '|---|---:|---:|---:|---:|',
  ...report.leagueCollection.map(x => '| ' + x.name + ' (' + x.slug + ') | ' + x.collectedMatches + ' | ' + x.completeCorners + ' | ' + x.completeCards + ' | ' + x.summaryFailures + ' |'),
];
await fs.writeFile('artifacts/espn-corners-cards-model-evaluation.md', lines.join('\n'));
console.log(lines.join('\n'));
