# Free-First, Lean-Model Selection Policy

Status: Adopted project decision
Project: Simo Kora Basketball AI
Initial competition: NBA only

## 1. Cost boundary
- Build and evaluate the project using free data sources, free tiers, and existing project infrastructure wherever practical.
- Do not purchase, subscribe to, or activate a paid API/service without the user's explicit approval.
- Do not create a new paid account or incur usage charges as a side effect of development.
- Record source limits, rate limits, licensing terms, coverage gaps, and data-quality risks before choosing a provider.
- If free data is insufficient for a reliable test, report the limitation rather than silently substituting paid data or fabricating missing values.

## 2. Model scope
- Keep the first version deliberately small and understandable.
- Develop only two or three materially different candidate models, not a large collection of superficial variants.
- Candidate models should have clear hypotheses and use only features available before tip-off.
- Prefer a simple, reproducible baseline. Add complexity only when a measured experiment justifies it.
- Avoid building an unnecessarily sophisticated model or promising that any model will be strong before testing.

## 3. Fair comparison protocol
- Compare all candidates on the same eligible games, information cut-off, target definitions, and evaluation windows.
- Use chronological walk-forward evaluation and strict prevention of future-data leakage.
- Preserve immutable pre-game predictions and store actual outcomes separately.
- Report sample size, coverage, missing-data exclusions, and uncertainty alongside every metric.
- Evaluate probability quality with Brier Score and Log Loss; evaluate score predictions with MAE/RMSE where relevant. Use calibration diagnostics and bootstrap confidence intervals when sample size permits.
- Do not select a winner using hit rate alone, a cherry-picked date range, or in-sample performance.

## 4. Selection and release
- Select the best candidate only after it demonstrates a repeatable out-of-sample advantage across more than one chronological period.
- If differences are small, statistically uncertain, or dependent on incomplete data, keep the simpler baseline and continue shadow evaluation.
- No candidate is automatically promoted to production. Any production activation requires a separate review and explicit user approval.
- Basketball code, data, storage, routes, and UI must remain isolated from the football prediction engine. The original football Poisson engine is out of scope and must remain unchanged.

## 5. Initial candidate set
The initial experiment may contain up to three candidates:
1. A transparent team-strength baseline using season-to-date offensive/defensive performance and home-court context.
2. A pace-and-efficiency matchup model.
3. A regularized alternative only if free historical data is sufficiently complete to support a fair test.

The final candidate definitions must be frozen before the evaluation window is scored. Do not add candidates after seeing holdout results.

## 6. Operating principle
The winning model is the simplest candidate that demonstrates the most reliable out-of-sample performance under the agreed free-first constraints. Complexity is not a success criterion.
