# Pre-registered one-time reserved-500 success criteria

Status: FROZEN BEFORE RESERVED OUTCOME ACCESS
Freeze date: 2026-12-11
Scope: five requested challengers only: Engine C NB r=6, Scoreline B, Scoreline C, Fitted NB, COM-Poisson.
Reference: original Poisson, unchanged.
Reserved split SHA-256: f3d7fcc77bc73a6bef29d18719b7723493fdca0121b886d2763cb0e95997213f
Reserved fixtures: 500.

This document is the decision rule. It must not be edited after any reserved outcome label or aggregate result is read. Any correction after opening invalidates the one-time test and cannot be used to re-run this same reserved cohort.

## 1. Markets and primary score

Five statistically distinct market families are tested:

1. Home win: binary Brier for P(home win).
2. Away win: binary Brier for P(away win).
3. Goals total: binary Brier for P(over 2.5). Under 2.5 is reported as its complement and has exactly the same Brier when probabilities are coherent; it is not a second independent hypothesis.
4. BTTS: binary Brier for P(both teams score).
5. Exact score Top-5: normalized multiclass scoreline Brier over the complete frozen score grid, defined as 0.5 * sum over score cells of (p_cell - one_hot_cell)^2. Also report Top-1, Top-5 hit rate, MRR, and exact-score log loss.

For the first four families, lower binary Brier is better (range 0 to 1). For exact score, lower normalized multiclass Brier is better (range 0 to 1).

## 2. Minimum practical improvement

For every challenger-market pair, define delta = challenger Brier - original Poisson Brier.

A market can be declared a challenger win only if all applicable conditions hold:

- Absolute Brier improvement is at least 0.005: delta <= -0.005.
- The paired cluster-bootstrap 95% confidence interval for delta is entirely below zero.
- Holm-adjusted p-value is below 0.05 across all 25 pre-registered comparisons (5 challengers x 5 market families).
- The candidate's market-specific Log Loss does not deteriorate by more than 0.005 absolute versus Poisson.
- The paired comparison uses identical fixture IDs for that challenger and Poisson. No missing forecast is imputed.

For Exact Score Top-5 specifically, the above Brier conditions must hold and Top-5 hit rate must not be lower than Poisson; MRR must not deteriorate by more than 0.005. Report all Top-1/Top-5/MRR/log-loss results even if the Brier gate fails.

The 0.005 threshold is an absolute score-point threshold, not a relative percentage.

## 3. Uncertainty and coverage

- 5,000 paired bootstrap resamples, clustered by (prediction date, league), matching the frozen research protocol.
- Apply Holm correction to the complete family of 25 challenger-market hypotheses. Do not drop failed or inconvenient comparisons.
- A challenger-market result is eligible for a win only with at least 475 valid paired fixtures out of 500 (95% coverage). Otherwise classify it as insufficient coverage, not a win.
- Publish denominators, missing rows, exclusions, cutoff checks, and all deltas/intervals.
- Under 2.5 is reported explicitly, but not double-counted in Holm because it is the exact complement of Over 2.5 for coherent distributions.
- A tie, inconclusive interval, improvement smaller than 0.005, or failure of any gate means: NO WIN / keep Poisson.

## 4. Direction and specialist assignment

A candidate is a specialist for a market only if it passes every gate for that market. A win in one market does not transfer to another market. A candidate that improves another aggregate metric but fails the target market Brier gate is not assigned that market.

If no candidate passes, original Poisson remains the market default. If multiple candidates pass one market, rank them by lower Brier; report uncertainty and do not claim they differ unless a direct paired comparison supports it.

## 5. One-time rule and prospective gate

- Reserved labels may be accessed once, after all scripts, source commits, parameters, scoring adapters, and this criterion are committed and hash-verified.
- The one-time run must write an immutable run manifest and output hashes. Do not rerun against this reserved cohort after seeing any result, including after a negative or inconclusive result.
- Debugging before label access is allowed only on tuning/selection data or synthetic fixtures.
- After the reserved result, any candidate that passes still remains research-only until it passes a separate prospective test: forecasts are stored immutably before kickoff with fixture ID, kickoff, cutoff, engine/version/source SHA, full probabilities/Top-5, input hash, prediction hash, and creation timestamp. No post-kickoff reconstruction or edits.
- No production route, PR merge, or Poisson change is authorized by this document.

## 6. Frozen model versions

- Engine C: independent Negative Binomial marginals, fixed r=6, original lambdas unchanged.
- Scoreline B: five residual features, ridge 0.5, weights fit on tuning only.
- Scoreline C: Scoreline B plus 1-1 indicator, ridge 0.5, weights fit on tuning only.
- Fitted NB: phiHome=0.005, phiAway=0.045; penalty=0.1 selected on chronological tuning folds.
- COM-Poisson: nuHome=1.00, nuAway=0.90; means held equal to original Poisson lambdas.

The original frozen manifest and all local scoring-script SHA-256 values remain authoritative. The repository must contain byte-identical copies of those scripts before the reserved labels are opened.
