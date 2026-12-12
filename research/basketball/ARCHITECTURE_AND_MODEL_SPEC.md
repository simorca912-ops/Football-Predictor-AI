# NBA Research Architecture and Frozen Candidate Specification

Status: Research-only specification
Date: 2026-12-12
Branch: research/nba-basketball-ai-foundation-20261212

## Repository boundary audit

Observed repository structure:
- React 19 + TypeScript + Vite client, served by Express in `server.ts`.
- Football API routing and orchestration currently live in the root `server.ts` and `server/footballData.ts`.
- Football model logic lives in `src/shared/*`, including the protected Poisson implementation.
- Existing Supabase adapter `server/supabaseStore.ts` targets the shared `app_data` table and includes cleanup logic for existing football buckets.
- Existing verification scripts use Node/TypeScript and GitHub Actions. The current verification workflow does not run on this research branch by default.
- A native Android wrapper is also present in the repository.

## Isolation decision

For this research phase:
- Do not modify `server.ts`, `src/App.tsx`, football model files, football routes, existing Supabase storage, app navigation, or production configuration.
- Put all basketball research assets under `research/basketball/`.
- Put historical benchmark code under `research/basketball/benchmark/`.
- Keep the first benchmark executable as a standalone Python research job in GitHub Actions. This avoids adding runtime dependencies to the deployed app.
- Do not create tables or write to Supabase during model research.
- A future integration, if justified, will use separate modules such as `server/basketball/`, `src/shared/basketball/`, and `src/components/basketball/`, with separately named `/api/basketball/*` endpoints and isolated persistence. That integration is explicitly out of scope now.

## Free data candidate

Initial historical benchmark source: the public `llimllib/nba_data` DuckDB catalog at `https://basketball-data.billmill.org/nba/nba.duckdb`.

The repository documents NBA team game logs and game records, including historical seasons, stable NBA identifiers, game types, team scores, home/away status, pace, offensive rating and defensive rating. It also documents known coverage and data-quality caveats. This is a third-party data dump sourced primarily from NBA Stats, not an NBA-operated API. It is a research candidate, not a production data-provider approval.

Rules:
- Read only the minimum tables/columns required.
- No betting-line table, odds, spreads, totals or sportsbook prices may be queried or used.
- Filter to regular-season games and non-neutral home/away fixtures.
- Keep source URL, retrieval timestamp, query, row counts, and completeness notes in every report.
- If the public catalog is unavailable or its schema changes, fail closed and report the failure. Do not synthesize data.
- Confirm data reuse/licensing terms before any public or commercial redistribution or production integration.

## Frozen model candidates

Both candidates use the same games, same cutoff dates, same minimum prior-game requirement and same probability mapping. The candidate definitions must not be changed after seeing holdout results.

### Candidate A — rolling points baseline
For each team, use only its previous games in the same season:
- Last 10 games' points scored and points allowed.
- Require at least 3 prior games per team.
- Estimate matchup points by averaging the home team's scoring with the away team's points allowed, and vice versa.
- Apply a home-court adjustment estimated only from earlier games in that season.
- Convert predicted margin to home-win probability with a fixed logistic scale of 12.5 points.

### Candidate B — pace and efficiency
For each team, use only its previous games in the same season:
- Last 10 games' pace, offensive rating and defensive rating.
- Require at least 3 prior games per team.
- Estimate matchup pace from both teams' prior pace.
- Estimate each side's efficiency from its offense and the opponent's defense.
- Apply the same prior-only home-court points adjustment as Candidate A.
- Convert predicted margin to home-win probability with the same fixed logistic scale of 12.5 points.

### Candidate C — simple Elo moneyline challenger
- Start each team at 1500 Elo at the beginning of each season.
- Add a fixed 100 Elo-point home-court advantage before calculating the pregame probability.
- Use the standard Elo probability divisor of 400 and K-factor of 20.
- Update ratings only after all games on a calendar date have been predicted; every update for that date uses ratings frozen at the start of the date.
- Evaluate only on the exact same eligible games as A and B (both teams have at least 3 prior games), while still updating Elo with earlier season results.
- Candidate C predicts moneyline probability only; it does not produce a score forecast and is not compared on score-error metrics.

No injury adjustments, player availability features, travel variables, player props, market odds, or post-game features in this first benchmark. These may only be considered later as isolated ablations after the core data and model comparison is sound.

## Walk-forward rules

- Process games in chronological date batches.
- Every feature for a game on date D must be calculated before adding any result from date D. This prevents same-day leakage between games.
- Reset team histories at the start of each season.
- Only final regular-season games with valid home/away team rows and required metrics are eligible.
- Both models are evaluated on exactly the same eligible games.
- Store pre-game predictions separately from actual outcomes.
- Report aggregate and season-by-season Brier score, log loss, accuracy, MAE, RMSE, sample size and exclusions.
- Lower Brier, log loss, MAE and RMSE are better; accuracy is descriptive only.
- Do not declare a winner if the difference is small, inconsistent across seasons, or based on too few games.
- No model is activated automatically. Shadow evaluation and explicit approval are required before any production proposal.

## Execution

The standalone workflow installs DuckDB and pandas in a temporary GitHub Actions runner, queries the public catalog read-only, runs the frozen walk-forward benchmark, and publishes CSV/JSON reports as build artifacts. It does not need an API key, database write permission, app secrets or paid services.
