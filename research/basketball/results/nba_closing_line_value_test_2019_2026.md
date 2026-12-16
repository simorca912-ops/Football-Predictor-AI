# NBA Closing-Line Value Test (Research Only)

**Status:** research-only; no production changes, no activation, no merge.
**Branch:** `research/nba-closing-line-value-test-20261216`
**Base commit:** `09dae4eaa6481daeaae771dd1902412ef82e2c2f`

## Objective

Evaluate the Baseline, Ridge, and Hybrid total-points engines against each game's listed closing total. Evaluate probabilities once per game at that market line, rather than treating multiple ladder lines for one game as independent observations. Keep the empirical residual-distribution probability layer visible as a calibration/selection layer, not as an independent fourth point-prediction engine.

## Data and protocol

- Historical source: `nba_2008-2026(1).csv`, seasons 2019-2026 (2018-19 through 2025-26).
- Rows: 10,231; walk-forward test predictions after warm-up: 10,079.
- Test dates: 2018-11-07 through 2026-06-13.
- Predictions are generated chronologically. All games on a date are predicted before that date's results enter team history.
- Residual probability distributions use only prior walk-forward prediction errors.
- The market line is the dataset's `total` field. It is treated as the listed closing total, not as an independently timestamp-verified closing quote.
- Baseline uses team-history features only. Ridge and Hybrid also include `market_total` as a feature, so they are market-informed comparators, not pure market-blind forecasts; this distinction must be retained in interpretation.
- Pushes are excluded from win-rate scoring. The market-line probability is conditioned on a settled Over/Under outcome.
- The 2025-26 season (season key 2026) is reported as the untouched final holdout.
- Confidence intervals are 95% percentile intervals from 10,000 day-cluster bootstrap resamples.
- No bookmaker Over/Under prices were present in the accessible historical CSV. The separate `NBA_ODDS.csv` file contains moneyline prices, not totals prices. Therefore realized ROI after bookmaker margin cannot be calculated from these files.

## Overall walk-forward probability metrics at each game's listed total

| Engine | Settled observations | Brier (lower is better) | Log Loss (lower is better) |
|---|---:|---:|---:|
| Baseline + empirical residual distribution | 9,894 | 0.2640 | 0.7235 |
| Ridge + empirical residual distribution | 9,881 | 0.2512 | 0.6957 |
| Hybrid + empirical residual distribution | 9,881 | 0.2501 | 0.6934 |

Ridge and Hybrid improve probability scoring relative to Baseline in this pooled walk-forward period. This is a probability-quality result, not proof of betting profitability.

## Actual closing-line selections, full walk-forward period

| Engine | Confidence gate | Bets | Wins | Hit rate | 95% day-bootstrap CI |
|---|---:|---:|---:|---:|---:|
| Baseline | >=70% | 794 | 383 | 48.24% | 44.80%-51.73% |
| Baseline | >=80% | 59 | 37 | 62.71% | 50.85%-74.63% |
| Baseline | >=90% | 1 | 1 | 100.00% | Not informative (n=1) |
| Ridge | >=70% | 25 | 13 | 52.00% | 28.57%-72.73% |
| Ridge | >=80% | 2 | 1 | 50.00% | 0.00%-100.00% |
| Hybrid | >=70% | 0 | 0 | Not available | Not available |

Top-two-per-day selection, without an additional confidence threshold:

| Engine | Bets | Hit rate | 95% day-bootstrap CI |
|---|---:|---:|---:|
| Baseline | 3,052 | 50.36% | 48.59%-52.14% |
| Ridge | 3,050 | 49.08% | 47.29%-50.87% |
| Hybrid | 3,050 | 49.61% | 47.82%-51.39% |

These intervals do not establish a stable edge over 50%. They also do not establish an edge over a conventional 52.4% break-even reference.

## Untouched 2025-26 holdout (season key 2026)

There were 1,322 games in the season; 1,312 settled at the listed total and 10 were pushes.

| Engine | Brier | Log Loss | Mean predicted Over probability | Actual Over rate |
|---|---:|---:|---:|---:|
| Baseline | 0.2695 | 0.7357 | 49.75% | 49.54% |
| Ridge | 0.2504 | 0.6939 | 49.94% | 49.54% |
| Hybrid | 0.2500 | 0.6931 | 50.33% | 49.54% |

Baseline confidence-gate results in the holdout:

| Gate | Bets | Wins | Hit rate | 95% day-bootstrap CI |
|---|---:|---:|---:|---:|
| >=60% | 534 | 249 | 46.63% | 42.51%-50.85% |
| >=70% | 124 | 60 | 48.39% | 39.49%-57.27% |
| >=80% | 13 | 6 | 46.15% | 23.08%-71.43% |

A threshold calibrated on prior seasons to target at least 70% precision selected a Baseline cutoff of 80.64% (42 prior selections at 71.43%). On the untouched 2025-26 holdout it selected only 13 games and achieved 46.15%, with a 95% day-bootstrap interval of 23.08%-69.23%. No valid prior-only cutoff met the 75% or 80% precision targets. Ridge and Hybrid had no prior-only cutoff meeting the 70% target with at least 25 selections.

## Interpretation of the 93% calibration figure

The previously discussed 93.28% actual / approximately 93.98% declared-confidence figure came from pooling predictions across the 11 ladder lines for each game. Those are repeated, correlated line-level observations, not 11 independent games per match. In the expanded eight-season ladder report, the corresponding pooled 90%+ bin was 93.33% actual against 94.06% mean declared probability.

When each game is counted only once at its listed closing total, the >=90% confidence group contained just one Baseline selection across the full test period; Ridge and Hybrid produced none. Therefore the 93% ladder-bin calibration result must not be described as a 93% betting win rate or as validated 93% confidence at the closing market line.

## Decision

- Keep Baseline, Ridge, and Hybrid as research candidates only.
- Keep the empirical residual-distribution layer as a probability-calibration/selection component, not a separate proven engine.
- Do not promote any model: no stable betting edge is demonstrated.
- Do not claim ROI or profitability without actual Over and Under prices at the relevant timestamp. No data purchase was made.
- No production code, Poisson engine, application output, or production database was changed.

## Follow-up data-source audit (2026-12-16)

A public NBA data project, `llimllib/nba_data`, documents a `betting_lines` table covering NBA games from 2012 onward. Its documented source mix is:

- 2012-2022: SportsbookReview archive (`sbr`), with opening/closing totals and spreads but no Over/Under prices.
- 2020-2026: The Odds API consensus closing total/spread, but no side prices.
- Season 2026 onward: ESPN site API provider rows (DraftKings, provider_id `100`; ESPN BET provider_id `58` until 30 Nov 2025) include closing total and `close_over_odds` / `close_under_odds`.

The same data dictionary says the archived SBR scrape has known corrections applied in ingestion, including swapped spread/total fields in about 7% of games, and that the final Finals game is missing in some older seasons. Therefore any join must retain provider provenance and exclude/null-check invalid odds; never silently treat a consensus total as a bookmaker quote.

This is a promising no-purchase route for a narrow price-aware test on games with real side prices, especially 2025-26 season-key 2026. It does **not** yet supply a verified full 2018-2026 Over/Under-price history. The data dictionary and catalog are publicly documented at:
- https://github.com/llimllib/nba_data/blob/main/docs/DATA_DICTIONARY.md
- https://basketball-data.billmill.org/nba/nba.duckdb

The external parquet/catalog endpoint could not be fetched in this execution environment, so no new price-aware ROI computation has been run. This is a data-access blocker, not a negative model result. Do not substitute the listed total alone for actual Over/Under prices, and do not claim ROI until the price rows are joined and validated.

### Additional free price-bearing sample discovered

A second public source, Odds-API.io's Hugging Face dataset `odds-api-io/historical-closing-odds-sample`, exposes a CC BY 4.0 sample with 2,123 matches across the Premier League, NBA, and NHL from 8 Dec 2025 to 15 Jun 2026. It contains 46,254 bookmaker-market rows from 10 bookmakers. Its columns include event ID, league, kickoff, teams, final scores, bookmaker, market, line, and separate `price_over` / `price_under` fields. This is materially closer to the needed ROI test because both sides' actual quoted prices are represented.

The dataset page exposes a 6.46 MB CSV and a Parquet file. However, direct file download and the dataset-server row endpoint were inaccessible from this execution environment. The NBA subset row count and price coverage have therefore **not** been independently extracted or validated, and no ROI result has been calculated from this sample. Its partial-season 2025-26 window can only serve as a supplementary price-aware sample, not as a replacement for the eight-season historical test or a fully independent season holdout.

Sources:
- https://huggingface.co/datasets/odds-api-io/historical-closing-odds-sample
- https://odds-api.io/historical-odds-api

### Required next calculation once the price-bearing rows are available

1. Join predictions to odds on stable game ID (or validated team/date matching) and provider.
2. Use only odds timestamped before tip-off; select each provider's last pregame quote.
3. Remove vig per game using both Over and Under prices: normalize the two implied probabilities.
4. Compute realized unit-stake net ROI from the actual selected side price, with pushes voided and overtime settlement matching the source market.
5. Report coverage, missingness, bets, hit rate, mean odds, no-vig probability, ROI, and day-cluster 95% confidence intervals. Compare against market-only baseline and the three research engines.
6. Keep the 2025-26 season as a holdout if any tuning uses earlier price-bearing observations; do not tune and evaluate on the same season.


### Third-party cross-check: public NBA closing-line consensus file

A separate Hugging Face dataset, `minmaxxxer/nba-closing-lines-ats-2025-26`, documents 1,315 games from the 2025-26 season and reports consensus closing totals plus a no-vig `close_over_prob`. Its README reports 49.5% Over at the close and a median of 23 bookmakers. This could support an independent market-probability benchmark and a cross-check of game totals, but it does **not** expose the actual paired Over/Under prices in its published columns. Therefore it cannot by itself produce realized price-based ROI.

A further GitHub data index, `nickth3man/basketball-data-index`, documents `nba_detailed_odds.csv` as timestamped market-level Total selections with Odds, matchup and timestamp columns, which would be suitable in principle. However, the repository Contents fetch returned 404 for the indexed CSV path and for its companion main-lines CSV in this run. The schema dictionary was retrievable, but not the odds rows. Treat this as a lead requiring independent file availability verification, not as acquired data.

Sources:
- https://huggingface.co/datasets/minmaxxxer/nba-closing-lines-ats-2025-26
- https://github.com/nickth3man/basketball-data-index
