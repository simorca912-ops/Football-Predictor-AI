# Simo Kora Basketball AI — NBA Project Charter

Status: Research only. No production code or runtime behavior changed.
Research branch: research/nba-basketball-ai-foundation-20261212

## Scope
- Initial competition: NBA only.
- Build an independent basketball data and prediction subsystem inside the existing Simo Kora app.
- Preserve all existing football behavior and the original Poisson engine as immutable production behavior.
- No odds, implied probabilities, sportsbook lines, or market prices may enter model features, probability calculations, candidate ranking, or model selection.
- Never activate an experimental model automatically.

## Workstream 0 — repository and boundary audit
- Existing app uses React, TypeScript, Vite, Express.
- Existing server has football-specific data, routes, stores, and prediction logic.
- Existing persistence includes a Supabase key/value store and local-file patterns.
- New basketball code must live in separate basketball-specific modules, types, routes, tests, and storage keys/tables.
- Do not edit football engine files, football route behavior, existing tables, secrets, or production configuration as part of the initial research.

## Candidate data sources to evaluate
1. NBA.com Stats and official NBA injury reports:
   - Official public statistical and injury-report surfaces.
   - Injury reports are updated during the day and carry participation statuses.
   - Public stats endpoints/wrappers may be undocumented or operationally fragile; validate access, completeness, and terms before relying on them.
2. Sportradar NBA API:
   - Official-source licensed feeds, including schedule, game, team/player, advanced statistics, and injuries.
   - Requires server-side API key and commercial plan evaluation.
3. BALLDONTLIE NBA API:
   - Published REST API and documented tiers.
   - Free tier currently lists teams, players, and games; player stats and injuries require paid tier; advanced/team averages and deeper metrics require GOAT tier.
   - Evaluate cost and endpoint completeness against the minimum feature set.
4. DunkAPI:
   - Advertises historical NBA games, box scores, play-by-play, ratings, and daily injury captures.
   - Validate licensing, data definitions, historical completeness, freshness, and cost before use.

No provider is approved yet. Do not create an account, subscribe, or request/insert credentials without the user's explicit action. Keep all API keys server-side in environment secrets; never commit credentials.

## Minimum viable historical data contract
- Game identity, season, season type, scheduled tipoff, home/away team IDs, final status and final score.
- Team game logs and pre-game rolling features.
- Possessions/Pace, Offensive Rating, Defensive Rating, Net Rating, Four Factors where available.
- Player box-score participation/minutes and key production; injury/availability status with source and timestamp.
- Data provenance, fetched_at, source, coverage flags, and null/missing reason.
- Preserve as-of timestamps so a backtest can reconstruct only information available before tipoff.

## Initial model candidates (research hypotheses, not approved algorithms)
- Baseline: league/team prior plus home-court and season-to-date team scoring/allowance, with rolling recency-weighted form.
- Model B: pace and offensive/defensive efficiency matchup model.
- Model C: regularized possession-level or score-distribution model, only if data supports it.
- Availability/rest/travel adjustments tested as isolated ablations, not assumed beneficial.

## First prediction markets
1. Moneyline: home win / away win.
2. Full-game total points: over/under at fixed, predeclared thresholds.
3. Team totals: home and away points.
Later: spread/margin, quarter markets, and player props only after core model validation.

## Evaluation protocol
- Strict chronological walk-forward splits; no random split as the primary result.
- All features must be built as-of the prediction timestamp; no post-tipoff or postgame leakage.
- Store immutable pregame predictions and evaluate only after final results.
- Metrics: Brier score and log loss for win probabilities; MAE/RMSE and distribution calibration for points/totals; calibration curves and confidence intervals.
- Compare against simple baselines and report sample sizes, missing-data coverage, and uncertainty.
- Require consistent out-of-sample gains over multiple time windows before any activation proposal.
- Shadow mode first; explicit user approval required for activation.

## Immediate next tasks
1. Finish route, UI, test, and storage boundary audit.
2. Compare candidate providers against a fixed NBA data checklist and total cost.
3. Establish data quality checks and an NBA historical manifest before fitting models.
4. Implement a provider adapter and ingestion only after a source is approved.
