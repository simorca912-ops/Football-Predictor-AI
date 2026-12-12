# First NBA Over-Only Benchmark Results

Status: Initial diagnostic completed; not an activation decision
Run: GitHub Actions run 48919904672
Generated: 2026-12-12
Branch: research/nba-basketball-ai-foundation-20261212

## What was tested

- 7,239 walk-forward pregame model forecasts were generated across the existing evaluation period.
- Historical odds were available with both a closing full-game total and a paired Over price for 1,193 of those games.
- The matched odds provider selected by coverage was DraftKings.
- Odds were joined only after model forecasts were generated and saved. Odds did not enter model features, projections, probabilities, or candidate selection.
- A/B are the existing score-projection candidates. C-Total is a separate research-only rolling recent-game-total baseline; it is NOT the existing Elo moneyline candidate C.
- A model supported Over when its independently generated full-game total projection was strictly above the exact closing main total line. The Over was graded at that same line and paired price.

## Results

| Candidate | Over picks | Wins | Losses | Hit rate | 95% Wilson interval | Flat-stake ROI |
|---|---:|---:|---:|---:|---:|---:|
| A | 617 | 284 | 333 | 46.03% | 42.13%–49.97% | -12.16% |
| B | 496 | 235 | 261 | 47.38% | 43.02%–51.78% | -9.58% |
| C-Total | 616 | 283 | 333 | 45.94% | 42.04%–49.89% | -12.33% |

## Odds bands actually observed

All matched Over prices in this sample were in the 1.80+ decimal-odds band (observed range 1.8475–1.9804; median 1.9091). There were no matched picks in the <1.30, 1.30–1.50, or 1.50–1.80 bands.

Therefore, this run does NOT establish how the models perform specifically at odds around 1.30. It only evaluates model support against the bookmaker's main total, whose Over price was approximately 1.9 in the available sample.

## Data coverage limitations

- The 1,193 matched games are from seasons 2025-26 and 2026-27; the 6,046 unmatched forecasts are earlier games for which this public table does not supply paired Over prices.
- The catalog has 23,554 betting-line rows overall, but paired Over prices are present only in recent seasons (2025-26 and 2026-27).
- The table does not expose quote timestamps. Closing prices are pregame closing snapshots, but cannot be proven available at each model's exact forecast timestamp.
- This is a main-total test, not an alternate-total ladder test. It does not find a model's chosen alternate line at 1.30.
- The source is a public third-party archive; provider naming and provenance remain subject to source documentation.

## Interpretation

No candidate demonstrated profitable Over performance in this first main-line diagnostic. B had the highest hit rate and least-negative ROI, but the confidence intervals are broad and include 50%; the evidence is not sufficient to declare B a winner or activate it.

The user's intended 1.30 test requires historical alternate total lines with their own Over prices. The currently validated public table does not contain those alternate ladders. Do not infer a 1.30 line or price from the main line.

## Next research step

Continue searching for a free, redistributable NBA alternate-total archive with line, Over price, bookmaker, quote timestamp, and game ID. If none is available, keep the main-line result as a limited diagnostic and do not buy a paid data package without user approval.
