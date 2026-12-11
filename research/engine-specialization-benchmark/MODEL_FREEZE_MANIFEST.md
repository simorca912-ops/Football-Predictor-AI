# One-time challenger evaluation freeze

Freeze date: 2026-12-11
Research branch: `research/engine-specialization-benchmark-20261211`
Branch tip before this freeze manifest: `dd02652fa8e77d8b6a734b1b8780acae6aff8f0c`

This freeze pins the candidate set and parameters before the reserved 500-match challenger labels are evaluated. No model or hyperparameter may be changed after viewing the reserved results.

## Frozen data

| Item | Value |
|---|---|
| Backtest cohort SHA-256 | `ad30beb1131ab31dfe205a73d8ddd641537f075eb7cf12c7bcba6ac88fcd9015` |
| Feature snapshot SHA-256 | `1bebd7323a47f8a20a4abadb023b9ef4513ddfa040df880c9ed4bf4154c06461` |
| Canonical cohort SHA-256 | `46580a2b639399b5fcf0eb72339e56a3cfbf199ece81c7e0afde6753118d1589` |
| Tuning split SHA-256 | `7a6f67ecb2275bc6f31b791efb51861a85219f1ab5c31804a25b5041400c2439` |
| Selection split SHA-256 | `6d981ae5b9edec2de1d59f71df8f4d826bf12f9c77ad5b2327bb37317ea3a4a7` |
| Reserved split SHA-256 | `f3d7fcc77bc73a6bef29d18719b7723493fdca0121b886d2763cb0e95997213f` |
| Tuning / selection / reserved | 1,499 / 501 / 500 |
| Reserved feature joins | 500/500; cutoff and kickoff match 500/500 |

The reserved partition is `RESERVED_FOR_ONE_TIME_CHALLENGER_EVALUATION`. Its outcome labels are to be read once only after this freeze. Poisson has previously been evaluated across all 2,500 historical fixtures, so the reserved partition is not a fresh holdout for Poisson itself.

## Frozen candidates and parameters

1. **Original Poisson / Engine A:** reference only; unchanged.
2. **Engine B v0.3.0:** close-lambda threshold 0.25; maximum draw boost 0.015; gentle smoothing strength 0.02; binary neutral band [40,60]; source commit `afe946eec6614bede392b50b07674d67a84fe326`.
3. **Engine C NB r=6:** independent Negative Binomial marginals, fixed r=6, original lambdas unchanged.
4. **Simou Hybrid V3:** model ID `simou-hybrid-v3-frozen-2026-12-08`; source commit `1e65712807fbd2f367df068bbee8e42eec7ac182`; frozen model parameters unchanged.
5. **Scoreline B:** five residual features; ridge 0.5; weights fitted on tuning only.
6. **Scoreline C:** Scoreline B plus 1-1 indicator; ridge 0.5; weights fitted on tuning only.
7. **Fitted NB:** phiHome=0.005, phiAway=0.045; penalty=0.1 selected on chronological tuning folds.
8. **COM-Poisson:** nuHome=1.00, nuAway=0.90; means held equal to Poisson lambdas.
9. **Temperature:** T=1.15, selected on chronological tuning folds.
10. **Empirical-Bayes scoreline:** k=50; cells 0-0 through 5-5; factor clamp [0.5,2.0].
11. **Zero-Inflated Poisson:** piHome=0, piAway=0.015; mean-preserving rates; penalty 0.05.
12. **Competition Context V5 Snapshot:** six context features; ridge=1; alpha=1.
13. **Competition Context V3-Elo Snapshot:** V5 snapshot features plus Elo difference; ridge=1; alpha=1.
14. **Competition Context V2 Blend Snapshot:** six context features; ridge=1; alpha=0.1 selected on three expanding folds of tuning only.
15. **Competition Context V3-Elo Blend Snapshot:** Elo-extended features; ridge=1; alpha=0.1 selected on three expanding folds of tuning only.

The four Competition Context candidates are snapshot adaptations, not exact full-history replays. Their feature definitions and this limitation are frozen as documented in `results/COMPETITION_CONTEXT_SNAPSHOT_ADAPTATION_SCREEN.md`.

Degenerate variants remain excluded: Scoreline A multiplier=1, Bivariate Poisson q=0, and Poisson-NB mixture weight=1. Rejected direct market GLMs and standalone Dixon-Coles are not reopened in this one-time evaluation.

## Local scoring-script hashes

The scripts below were executed against the frozen cohort in the current research session. Their exact SHA-256 values are pinned here. The scripts are local analysis artifacts and are not yet committed as repository source files; do not claim the repository workflow independently reproduces every model.

| Script | SHA-256 |
|---|---|
| `run_selection_all_candidates.py` | `295f8d75057c914bee3bcbd255549349956ad9da4300b763f29a47297f633252` |
| `run_bivariate_nb_selection.py` | `e629efeb2409dc1f21fcbd255549349956ad9da4300b763f29a47297f633252` |
| `run_cmp_mix_temp_selection.py` | `049f93c938bec30858eff1a624888438db7461e2658c515382f507324edc8672` |
| `run_eb_scoreline_selection.py` | `51124496df73aac82b0ab625a01466ceea83d9b8dc5e6047970488c21991fdcd` |
| `run_zip_selection.py` | `b26fbf2c555aa18d5acd749c61e9088c40f98b45e6d32e3ed9086f0070429fef` |
| `run_engine_b_v03_selection.py` | `f17c9ffc2df44ca9267492ec4e048163ef9920260929b87466e5ee23d63107a2` |
| `run_context_snapshot_selection.py` | `3033efa9e2dc7480cf35c639b8c1a46585ac5a3b3464909b82b87702be302a57` |

The reserved evaluation copies must differ only in the evaluation input path from the corresponding selection scripts. No feature engineering, parameter fitting, calibration, ranking, thresholds, or candidate membership may change.

## Scoring protocol for the one-time reserved evaluation

- Same 500 fixture IDs for every candidate.
- Same six-hour prior-result buffer and exact pre-match feature cutoffs.
- Brier and Log Loss for Home win, Away win, Over 2.5, Under 2.5, BTTS and coherent 1X2 where the model emits a joint score distribution.
- Exact Score: Top-1, Top-5, MRR, exact-score log loss.
- Paired cluster bootstrap by (prediction date, league), 5,000 resamples.
- Holm correction across all candidate-market comparisons.
- Publish denominators, missing rows, cutoff mismatches, and all exclusions.
- No tuning on reserved outcomes. No second attempt after viewing the reserved results.

## Approval boundary

This is a research-only freeze. It does not authorize production changes, application routing, GitHub merge, or Poisson modification. A candidate must show a repeatable, corrected advantage and then pass a genuinely prospective future-fixture confirmation before any production decision.
