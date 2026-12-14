# NBA Historical Odds Source Discovery (2024-25 / 2025-26)

Review date: 2026-12-14
Branch: research/nba-odds-feature-ablation-2024-26
Status: source discovery complete; model experiments BLOCKED pending timestamp-qualified odds input.
Production impact: none.

## Findings

### 1. llimllib/nba_data DuckDB catalog
- Catalog: https://basketball-data.billmill.org/nba/nba.duckdb
- Public repository/docs: https://github.com/llimllib/nba_data
- Table: nba.betting_lines
- Documented schema includes season, game_id, provider_id, open_total, close_total, open_over_odds, open_under_odds, close_over_odds, close_under_odds, and other markets.
- Documented archive sources include SportsbookReview opening/closing lines for 2012-2022 and The Odds API consensus closing totals for 2020-2026; provider values must remain separate.
- Important limitation: this table does not document per-quote timestamps. The source documentation describes consensus close as the median of books at the last snapshot before tip-off, but this does not prove availability at the experiment's proposed T-60-minute cutoff. Opening/closing values alone cannot establish exact as-of-T-60 availability.
- Existing audit script: research/basketball/benchmark/audit_over_odds_source.py. It is read-only and reports coverage/schema/sample/duplicates, but its output must not be interpreted as a timestamp audit.

### 2. vigarchive NBA odds history (best candidate; sample link verified)
- Dataset page: https://vigarchive.com/datasets/basketball-nba/
- Free Kaggle sample: https://www.kaggle.com/datasets/archangel0x01/basketball-nba-sample
- Advertises 2004-Nov 2026 coverage, 28,064 games, every recorded price change with UTC time, and 5.69M totals updates. Formats: Parquet/CSV.
- Public sample schema shows `match_id`, `bookmaker`, `line_slot`, `sequence`, `quote_time_utc`, `phase`, `line`, and paired price fields. Match metadata exposes `tipoff_utc`, team IDs, season and final scores. The full totals table schema still needs direct sample inspection before mapping Over/Under price columns.
- `phase` includes `prematch` in the displayed sample; the full archive also contains in-play records, so the ingestion must explicitly filter `phase == prematch` and `quote_time_utc <= tipoff_utc - 60 minutes`.
- Advertised full dataset price at review: USD 249 one-time. Standard license allows one-person research/analytics/model use and prohibits raw-file resale/sharing; credit required for published results.
- This is the strongest discovered candidate for the strict timestamped experiment. The Kaggle sample is publicly linked, but its downloadable contents have not yet been inspected in this environment. Do not purchase without explicit user approval.

### 3. SportsDataHQ / DunkAPI NBA odds package (new strongest commercial/API candidate)
- Product page: https://sportsdatahq.com/datasets/nba-historical-closing-lines-dataset
- Free sample ZIP: https://sportsdatahq.com/samples/data-packages/nba-history-odds-sample.zip
- Package schema documents `game_id`, `bookmaker`, `snapshot_type`, `captured_at` (UTC), `minutes_before_start`, total line and paired Over/Under prices, plus spread and moneyline prices.
- Package description says per-book opening/closing start July 2020 and snapshots between are included. The NBA Complete tier adds full intraday line history (36.9M pregame rows from 2020). The odds-only package is advertised at USD 349; History + Odds at USD 499; Complete at USD 799.
- Free API plan is advertised as 500 credits/month; one game costs 5 credits and a day 10 credits. This could support a small free pilot, but not a full 2-season benchmark without further access.
- Critical unknown: whether the standard NBA Odds package includes enough intermediate snapshots to reliably select a latest quote at or before T-60 for every game, or whether that density is only in Complete. The public sample ZIP was identified but could not be downloaded/inspected in this environment.
- Decision: inspect the free sample before any purchase. If it contains pregame `snapshot` rows with captured_at/minutes_before_start and paired total prices, run a coverage audit. Never assume closing rows qualify as T-60.

### 4. Other candidates
- DunkAPI odds history: https://dunkapi.com/data/nba-odds-history
  - Advertises opening/closing sportsbook lines and broad historical coverage, but historical archive fields are not established here as a complete per-update UTC time series. Not sufficient for strict T-60 without schema proof.
- HoopsAPI historical odds: https://hoopsapi.com/historical-data
  - Past seasons provide average closing odds; current season price changes are a separate product. Closing-only historical data is not sufficient for strict T-60.
- HoopsAPI docs: https://hoopsapi.com/features/historical-odds-api

## Executed source audit (GitHub Actions run 49186740364)

- Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/49186740364
- Result: completed successfully; artifact: `nba-historical-odds-catalog-audit`.
- Catalog rows: 23,565; duplicate `season + game_id + provider` keys: 0.
- The catalog uses integer season labels (start year): 2024 corresponds to 2024-25 and 2025 corresponds to 2025-26.
- Season 2024: 1,319 catalog rows/game IDs, one provider; opening and closing total lines present, but zero over-price fields.
- Season 2025: 1,321 catalog rows/game IDs, one provider; closing total lines present, but zero over-price fields and zero opening total lines.
- These row counts are not confirmed regular-season-only counts; the source catalog does not provide a verified regular-season/playoff filter in this audit. Do not treat them as the final benchmark cohort.
- Therefore this catalog offers a closing total-line feature for both target seasons, but it does not provide the paired prices required for no-vig probabilities / betting evaluation in those seasons. It also has no per-quote timestamps, so it cannot establish the T-60 cutoff.
- Price coverage begins in this catalog's 2026 season rows, which are not a substitute for either target season.
- Conclusion: the DuckDB catalog is **not eligible** for Experiment A's frozen T-60 feature set or Experiment B ROI testing on 2024-25 / 2025-26. Do not train on its closing lines as if they were pregame T-60 data.

### Validator implementation and CI verification
- Added `research/basketball/benchmark/validate_timestamped_odds_input.py`, a fail-closed input validator for normalized timestamped odds.
- Added four synthetic tests: valid paired T-60 totals, quote after T-60, in-play quote, and duplicate quote key.
- CI run 49187018097: successful; syntax compilation and all four synthetic tests passed.
- CI run 49186942629 initially exposed an empty-group edge case in the validator; it was fixed, then the successful run above verified the correction.
- This verifies validator behavior on synthetic fixtures only. It is not an audit of any real odds file and does not constitute a model benchmark.

## Decision gate

Do not run Experiment A or B until the odds input passes all of:
1. Timestamp per quote in UTC (or a documented conversion to UTC).
2. Quote timestamp strictly earlier than the frozen prediction cutoff (T-60 minutes).
3. Correct season/game/team mapping with audited join coverage.
4. Market and line semantics documented; Over and Under prices paired where no-vig probabilities are required.
5. Exclusion of in-play, post-tip, and post-cutoff quotes.
6. Duplicate and stale quote handling specified before looking at holdout outcomes.
7. Provider/bookmaker provenance retained and not silently pooled.
8. Coverage reported separately for 2024-25 and 2025-26.

## Next step

Inspect the free SportsDataHQ/DunkAPI sample ZIP first, because its published schema has captured_at and minutes_before_start and it advertises intermediate pregame snapshots. Also inspect the free vigarchive Kaggle sample. If either passes the T-60, market-pairing, coverage, and game-join gates, build the ingestion adapter and run both experiments on paired game IDs. If neither passes, report the exact missing fields and do not synthesize timestamps from opening/closing labels.

## Experiment integrity
- Experiment A may test odds as additional pregame features only after time-qualified availability is proven.
- Experiment B must leave M1-M4 predictions frozen; M5 alone consumes frozen forecasts plus odds.
- Forecast accuracy and betting ROI remain separate reports.
- No production changes, merge, paid purchase, or activation authorized by this research note.
