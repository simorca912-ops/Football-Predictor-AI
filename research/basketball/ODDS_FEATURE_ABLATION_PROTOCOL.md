# NBA Historical Odds Feature Ablation (Research Only)

## Purpose
Test two distinct hypotheses on NBA regular-season games from seasons 2024-25 and 2025-26:
1. **Experiment A: odds-aware forecasting**: each forecasting architecture receives only odds snapshots demonstrably available before tip-off, alongside pregame basketball features, to predict home points, away points, total points, and Low/Medium/High.
2. **Experiment B: odds-isolated value layer**: forecasting engines receive no odds. M5 alone receives their frozen predictions plus pregame odds and estimates expected value / hypothetical profitability. M1-M4 predictions must remain identical to the no-odds baseline.

This branch is research-only. No production code, football Poisson code, production predictions, slips, or user-facing behavior may change.

## Cohort and temporal protocol
- Target cohort: completed NBA regular-season games in 2024-25 and 2025-26.
- Include only games with a valid pregame odds snapshot and complete score labels for the relevant comparison. Report odds coverage and excluded games by season; never silently shrink the cohort.
- Basketball features must be computed strictly before scheduled start. Include attack, defense, pace, possessions, efficiency, home/away splits, rest, standings/strength, and prior scoring against strong/middle/weak opponents.
- For each target season, fit only on earlier seasons: 2024-25 targets may train on 2020-21 through 2023-24; 2025-26 targets may train on 2020-21 through 2024-25. Do not use target-season labels to fit that season's predictions.
- Odds timestamps must be strictly earlier than tip-off. Use a predeclared consistent snapshot rule, such as the latest snapshot at or before 60 minutes pre-tip when available. Never use live, in-play, post-tip, or postgame odds.
- Tune only through forward-chaining validation inside earlier seasons. Do not tune on 2025-26 holdout results.

## Models
- M1: direct home/away points baseline.
- M2: pace × points-per-possession decomposition.
- M3: direct scoring with team-strength and opponent-tier matchup features.
- M4: pace × efficiency with strength/matchup features.
- M5: separate value evaluator, not a score forecaster. In Experiment B it receives frozen M1-M4 predictions and pregame odds.

## Experiment A: all forecasters see odds
For every M1-M4 architecture, run paired versions on exactly the same game IDs: (a) no-odds control and (b) odds-aware version with the same basketball features plus pregame market data. Available odds fields may include total line, moneyline prices, spread prices, timestamp, and bookmaker identity. Keep raw prices and derived no-vig probabilities separate. Odds must never become labels.

Compare home/away/total points MAE and RMSE; Low/Medium/High accuracy, balanced accuracy, macro-F1, per-class precision/recall; calibration for probabilistic outputs; season-by-season and combined results with confidence intervals; paired bootstrap on identical game IDs. Class bands: Low <=200, Medium 201-225, High >=226.

## Experiment B: odds visible only to M5
- M1-M4 use original odds-free features and generate frozen predictions.
- M5 combines those predictions with pregame odds and estimates expected value after bookmaker margin and settlement rules.
- Evaluate predictive metrics separately from betting metrics.
- Betting metrics: qualified bets, win rate, net return, ROI, maximum drawdown, and confidence intervals. Include every eligible game and report pass/no-bet decisions; do not cherry-pick.
- Use decimal odds and explicit settlement rules, including push handling for totals/spreads. Historical positive ROI is not proof of future profit.

## Data contract (required input, not assumed to exist)
A historical odds file must be supplied or retrieved from a documented source. Required minimum columns:
season, game_id, snapshot_time_utc, scheduled_start_utc, bookmaker, market, selection, line, decimal_odds

Recommended conventions: moneyline selections home/away; totals over/under with quoted total in line; spreads home/away with quoted handicap in line. Retain source/provider and retrieval metadata. Deduplicate by game, bookmaker, market, selection, line, and snapshot timestamp.

Before scoring, audit: odds timestamp < scheduled start; decimal odds > 1.0; both sides present when deriving no-vig probability; consistent game ID mapping; no duplicate snapshots after selection rule; coverage by season, market, bookmaker, and time-to-tip; zero post-tip odds rows. If historical odds cannot be sourced or verified, stop before fitting and report the missing dependency. Never fabricate or infer historical odds.

## Acceptance and interpretation
Odds-aware models count as improved only if paired out-of-sample gains repeat across seasons, materially improve point-error or class metrics, and survive paired uncertainty analysis. Win rate/ROI alone does not prove better score forecasting. Experiment B is judged separately and must not alter M1-M4 forecasts.

## Safety gates
- Research branch only; no merge or activation.
- No odds or implied probabilities in the no-odds control.
- No post-tip data, target-season training leakage, or holdout-driven tuning.
- Disclose sample size, coverage, exclusions, uncertainty, and limitations.

## Free-only fallback (2026-12-14)

The project has a hard zero-cost budget. See `research/basketball/FREE_ONLY_RESEARCH_PLAN.md` for the free-source inventory and gates.

If timestamped paired T-60 Over/Under prices are unavailable but timestamped T-60 total lines exist, run a **line-only feature ablation**:
- Control: frozen M1-M4 baseline with no odds/market line features.
- Candidate: identical training protocol and game IDs, with only the verified T-60 total line added as an input feature.
- Evaluate total-points MAE/RMSE and probabilistic calibration; report paired bootstrap intervals and season-specific results.
- Do not calculate ROI, no-vig probabilities, or M5 EV from line-only rows.
- Do not substitute closing lines for T-60 lines. A separate closing-line benchmark may be reported only under a clearly different cutoff label.
- Do not treat a tiny free sample as a model benchmark.

Paid data and API-credit budget is USD 0. No paid access, production change, merge, or activation is authorized.
