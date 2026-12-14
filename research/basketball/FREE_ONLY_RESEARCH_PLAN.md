# NBA Free-Only Research Plan

Date: 2026-12-14
Branch: `research/nba-odds-feature-ablation-2024-26`
Budget: **USD 0. No paid datasets, subscriptions, API credits, or vendor purchases.**
Production impact: none.

## Decision

The project continues using free public data only. The SportsDataHQ sample audit supplied by the user establishes that the sample's T-60 snapshots contain a total line but no paired Over/Under prices; closing prices are around T-9. Therefore:

- A T-60 total line is a valid feature candidate only when its own timestamp and game join are verified.
- A T-60 total line without prices is not a priced quote.
- No T-60 ROI, no-vig probability, or M5 value calculation may be produced from line-only rows.
- Closing lines/prices are not substitutes for T-60 values.
- No source with missing quote timestamps may be silently relabelled as T-60.
- Do not use the three-game vendor sample as a model-performance benchmark.

## Free data routes found

### Route A: Vigarchive free Kaggle sample (first priority to inspect)
- Dataset page: https://vigarchive.com/datasets/basketball-nba/
- Free sample: https://www.kaggle.com/datasets/archangel0x01/basketball-nba-sample
- The publisher describes the full NBA archive as timestamped price changes, including 5.69M total-points updates, with UTC quote times and a pregame/in-play phase field.
- The public page's displayed sample currently shows the spread table, not the complete totals table schema. The sample's actual files and season coverage still need inspection.
- Use only the free sample. Do not purchase the $249 archive.
- Inspection gate: confirm the sample includes `odds_totals`, quote timestamp, phase, line and paired Over/Under prices; measure how many regular-season games have paired prematch quotes at or before T-60. If the sample does not include enough target-season games, report the coverage and stop rather than extrapolate.

### Route B: Free closing-line benchmark, 2020-21 through 2025-26
- Public research page: https://thefantasymonitor.com/lines/
- Its Data Health section reports 7,776 NBA games, including 7,230 regular-season games, with closing spread and total lines from three free/openly licensed sources.
- The page explicitly says its free sources do not include opening lines or historical timestamps.
- Use only as a separate **closing-line benchmark** after obtaining/reconstructing the downloadable source files and verifying license, game joins and season filters.
- Do not feed these close lines into a T-60 forecast feature set. They may be used to compare a model's point forecast error against the market close, clearly labelled as a different cutoff.
- No ROI claims from closing lines without valid paired prices and settlement/odds data.

### Route C: Hugging Face free CC BY 4.0 sample
- Dataset: https://huggingface.co/datasets/minmaxxxer/nba-closing-lines-ats-2025-26
- Public viewer reports about 1,315 rows for 2025-26 and includes regular-season/postseason labels, scores, opening/closing totals and closing over probability.
- It is closing-line data, not a timestamped T-60 feed, and it covers only part of the 2025-26 season.
- It may support a small, separate close-line benchmark after filtering regular-season rows and verifying source/game identity. It cannot support T-60 feature ablation or historical ROI by itself.

### Route D: Free SportsDataHQ/DunkAPI season pack
- Page: https://sportsdatahq.com/data/dunkapi
- A free 2025-26 season pack is advertised with 22 CSV files and game/team/player/statistical data. This is useful for free basketball labels/features, but the public description does not establish timestamped T-60 OU odds.
- Treat odds as unavailable unless a free file explicitly contains verifiable timestamps, total line and paired prices. Do not spend API credits without the user's approval.

## Free experiment sequence

1. **T-60 line-only adapter tests:** already implemented. It exports line-only rows separately from paired-price quotes and reports both coverages independently.
2. **Inspect the free Kaggle sample:** prioritize `odds_totals` and the timestamp/phase/price columns. This is the best public lead for a genuine free timestamped historical totals feed, but availability is not yet verified.
3. **If free T-60 paired prices exist:** normalize only prematch rows with actual UTC timestamps, regular-season game joins and paired prices. Run a coverage report first; no model training until coverage is adequate.
4. **If only T-60 lines exist:** test total-line feature value against the exact same game IDs and frozen no-line baselines. Score total-points MAE/RMSE and calibration. Do not calculate ROI.
5. **If no sufficiently large T-60 cohort exists:** run a separate closing-line benchmark using free data, explicitly label the later cutoff, and keep it separate from the T-60 experiment.
6. **M5 remains disabled for OU totals** until valid paired pregame prices at the chosen cutoff are available. Forecast models M1-M4 must remain odds-free in the control and unchanged in production.

## Reporting rules

Every report must show:
- exact source, license, seasons and regular-season filter;
- total games, matched games, missing labels, and excluded rows;
- timestamp coverage by time-to-tip;
- line coverage separately from paired-price coverage;
- forecast error separately from betting ROI;
- confidence intervals and season-specific results;
- no performance claim from a tiny sample.

## Cost and production guardrails

- Paid budget: **$0**.
- No paid download, subscription, API credit purchase, or paid trial.
- No changes to production models, app UI, prediction outputs, or slips.
- Research branch only; no merge or activation without explicit user approval.
