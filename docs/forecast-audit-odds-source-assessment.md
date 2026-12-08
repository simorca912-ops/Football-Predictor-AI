# Historical odds source assessment

Status: research-only source assessment. No odds have been joined to the frozen 933 fixtures yet.

## Primary free source: football-data.co.uk

- Season file index: https://www.football-data.co.uk/downloadm.php
- Dataset overview and terms: https://www.football-data.co.uk/data
- Column notes: https://www.football-data.co.uk/notes.txt
- 2026/27 season archive: https://www.football-data.co.uk/mmz4281/2627/data.zip

The source lists 2026/27 files and publishes downloadable CSVs. Its current main-league coverage maps to 8 of the 10 leagues in the frozen exploratory cohort:

| App league | football-data division |
|---|---|
| eng.1 | E0 |
| esp.1 | SP1 |
| ita.1 | I1 |
| ger.1 | D1 |
| fra.1 | F1 |
| ned.1 | N1 |
| por.1 | P1 |
| tur.1 | T1 |
| uefa.champions | Not covered |
| ksa.1 | Not covered |

The provider documents pre-closing and closing prices, with closing columns carrying a C suffix. The source notes describe the 1X2 average columns and over/under 2.5 columns. For this experiment, use only the closing market-average fields when present: AvgCH, AvgCD, AvgCA, AvgC>2.5 and AvgC<2.5. Do not use Pinnacle prices: the provider warns its public feed has been unreliable since 23 July 2025 and is no longer used in its market-average calculations.

The source is free for private individuals, but its terms explicitly exclude commercial data-training products and commercial automated bots/scrapers/AI. It is suitable for a private research audit only unless permission/licensing is obtained for commercial use. Do not copy the raw odds into the public app or production engine under the current terms.

## Secondary source: TipsAudit public record

The existing prospective capture/settlement code can join TipsAudit records only when the exact record ID and hash are present, the logged-before-kickoff flag is true, team order is unchanged, and the odds are valid. Treat this as a separate, sparse supplementary source. Never infer a match from team names alone or reuse a record without its exact ID/hash.

## Not a free odds source: Football Charts

Football Charts' free API provides results and probabilities but explicitly says the free tier carries no odds. Historical closing odds require a paid plan. It is therefore not a free substitute for this experiment.

## Preregistered 933-fixture matching protocol

1. Use only the 933 frozen exploratory fixtures. Do not read or score any prospective hold-out result.
2. Download the 2026/27 CSVs for E0, SP1, I1, D1, F1, N1, P1 and T1; store each source URL, retrieval time and SHA256.
3. Join by exact division code, local match date, normalized home-team name, normalized away-team name and unchanged home/away orientation. Convert the frozen UTC kickoff to the league's local timezone before comparing dates. Verify the CSV full-time score against the frozen fixture score. Ambiguous, fuzzy-only, reversed, or score-mismatched rows are rejected. Add aliases only after manual source verification and commit the alias map before scoring.
4. Accept only the documented closing AvgC fields. Missing odds stay missing. The CSV has no reliable per-row timestamp field in the documented schema, so record the line as source-documented closing odds; never manufacture an odds timestamp.
5. Remove the bookmaker margin by normalizing reciprocal prices. For 1X2, normalize all three reciprocal odds; for Over/Under 2.5, normalize the two reciprocal odds.
6. The blend is preregistered at 50% Poisson and 50% no-vig market probabilities. No weight fitting on Validation.
7. Report matched and rejected rows, coverage by league, raw odds, no-vig probabilities, 1X2 home/draw/away LogLoss, 1X2 Brier/RPS, Over 2.5 LogLoss/Brier, and per-league results. Compare Poisson and Poisson+Odds on exactly the same matched fixtures.
8. BTTS and Exact Score remain Poisson-only unless a separate, documented and verified odds source is found.

## Verified 933-only run (2026-12-08)

The GitHub Actions odds audit downloaded all eight 2026/27 CSVs. Each file contained the required closing-average 1X2 and Over/Under 2.5 columns. All source file SHA256 values and the joined raw odds are stored in `artifacts/forecast-audit-v2-odds-report.json` and `artifacts/forecast-audit-v2-odds-joined-933.json`.

- Exact matches: 253 fixtures (169 Tuning, 84 Validation).
- Rejected within the eight covered leagues: 548 fixtures; 529 had no exact team/date/orientation match and 19 failed the local kickoff-time check. No fuzzy-only joins were accepted.
- The other 132 of the 933 fixtures belong to Champions League and Saudi league, which are not covered by this source.
- Validation 1X2: Poisson LogLoss 1.04406; 50/50 Poisson+no-vig closing odds 1.00550; relative LogLoss improvement 3.69%; paired-bootstrap 95% CI for absolute LogLoss reduction [0.01072, 0.06638]; Holm-adjusted p=0.00880.
- Validation Over 2.5: Poisson LogLoss 0.71482; blend 0.68127; relative LogLoss improvement 4.69%; paired-bootstrap 95% CI for absolute LogLoss reduction [0.01056, 0.05799]; Holm-adjusted p=0.00760.
- These are statistically significant results on the 84 matched Validation fixtures, not proof across all 933 fixtures or all leagues. Per-league samples are small and are descriptive only. Accuracy did not improve in both markets, so the gain is specifically probabilistic scoring quality.
- No BTTS or Exact Score odds were used.

This result remains an audit-only candidate. It has not been merged into the app. The source's private-individual/non-commercial terms still prohibit using the raw odds in a commercial app without permission/licensing.
