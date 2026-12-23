# Market Discovery: Outcome Coverage Results

Run: GitHub Actions `51426242015`
Artifact: `market-discovery-outcome-coverage`
Source: ESPN public soccer API only.
Window: latest completed fixtures found across calendar years 2023-2026.
Generated: 2026-12-23.

## Verified counts

| Check | Count | Interpretation |
|---|---:|---|
| ESPN competition catalog entries | 220 | Full catalog inspected |
| Matches successfully inspected | 3,608 | 20-match target where available |
| Complete full-time home/away scores | 3,608 / 3,608 | Full-time goal markets have labels in this sample |
| Both teams have period-score arrays | 3,608 / 3,608 | Presence alone is not sufficient to call a first-half label |
| Exactly two periods for both teams | 3,304 / 3,608 | Candidate regulation-half structure |
| Exactly two periods and period sums equal official full-time score | 3,299 / 3,608 (91.4%) | Strict candidate first-half label |
| Four-period matches | 82 | Excluded from two-period market labels |
| Five-period matches | 222 | Excluded from two-period market labels |
| Summary failures | 2 | Remain missing, never converted to zero |
| Competitions with at least 20 sampled matches | 165 | Minimum diagnostic sample |
| Those with >=90% strict two-period verified coverage | 120 | First-half research shortlist |

The 3,299 strict candidate labels are based on both teams having exactly two period values and each team's period values summing to its official full-time score. Matches with four or five periods are excluded, as are period-score mismatches. The ESPN response currently supplies ordered period values rather than a separately named halftime-score field in this audit, so the research pipeline must preserve the raw period metadata and validate the first-period interpretation before model claims are made.

## High-priority competition checks

| Competition | Sample | Strict two-period coverage |
|---|---:|---:|
| English Premier League | 20 | 100% |
| English Championship | 20 | 100% |
| Spanish LALIGA | 20 | 100% |
| Spanish LALIGA 2 | 20 | 100% |
| German Bundesliga | 20 | 100% |
| Italian Serie A | 20 | 100% |
| French Ligue 1 | 20 | 100% |
| Dutch Eredivisie | 20 | 100% |
| Portuguese Primeira Liga | 20 | 100% |
| UEFA Champions League | 20 | 100% |
| MLS | 20 | 95% |
| FIFA World Cup | 20 | 90% |

## Market readiness

1. Full-time goals, team goals, clean sheet, win-to-nil, total-goal bands and result/total combinations: outcome labels are present for all 3,608 inspected matches. This is coverage evidence only, not a predictive performance result.
2. First-half goals and first-half team scoring: 3,299 strict two-period candidate labels exist. Only the 120 competitions meeting the 20-match and >=90% strict coverage gate enter the first-half research shortlist.
3. Second-half goals: may be derived only from valid two-period matches as full-time minus first-period score; it remains subject to the same validation and chronological feature requirements.
4. First team to score: not eligible from these data because event-level goal timing was not established.
5. Corners and yellow cards: retain the separate PR #135 diagnostic dataset and model evaluation; do not double-count those observations as a fresh independent confirmation.

## Important limitation

This is a coverage diagnostic, not the 1,000-match out-of-sample model test. No new market is approved. The next experiment must collect a larger chronological history, construct only prior-match features, split by time, and report per-market sample counts, majority baselines, Accuracy, Brier, LogLoss, calibration, confidence intervals, and per-competition stability. No odds or bookmaker prices are permitted in model inputs or selection.
