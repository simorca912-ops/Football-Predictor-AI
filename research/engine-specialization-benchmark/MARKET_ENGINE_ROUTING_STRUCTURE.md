# Market engine routing structure

Status: isolated structure scaffold only. No production market is routed away from original Poisson.

## Market tabs

The market surface is split into six independently addressable tabs:

1. `homeWin` — فوز المحلي
2. `awayWin` — فوز الزائر
3. `btts` — كلا الفريقين يسجل
4. `over25` — أكثر من 2.5
5. `under25` — أقل من 2.5
6. `exactScoreTop5` — أفضل 5 نتائج دقيقة

Each tab consumes one market key and resolves its engine through
`src/shared/marketEngineRouting.ts`. The preference is market-specific, not a
single global engine switch. Under 2.5 remains the complement of Over 2.5 for
joint score-distribution engines.

## Settings contract

The per-market settings object is `MarketEngineSelections`. Each market has
its own selected engine ID. All six defaults are `original-poisson`.

Registered candidate IDs:
- `engine-c-nb-r6`
- `scoreline-b`
- `scoreline-c`
- `fitted-nb`
- `com-poisson`

These candidates are marked `research-frozen` and `productionRoutable: false`.
The UI may display and persist a requested choice in a later UI commit, but the
production resolver must continue to return original Poisson until an engine
passes the held-out and prospective gates. No candidate may silently replace
Poisson because a preference was saved.

## Safety boundaries

- Do not change original Poisson lambdas, score matrix, or probabilities.
- Do not route any market to a challenger before the evaluation decision.
- Keep requested settings separate from the effective production route.
- Do not treat the reserved 500 as prospective evidence: Poisson has already
  been evaluated historically on the complete 2,500-match cohort.
- Persist future predictions before kickoff with fixture ID, exact kickoff,
  cutoff timestamp, engine ID/version/source SHA, market probabilities,
  scoreline ranking, input hash, prediction hash, and immutable creation time.
- Record the final result only after kickoff/completion; never overwrite the
  original forecast. Late/missing predictions are counted, not reconstructed.

## Next implementation steps

1. Add the six-tab market view and per-market settings controls, keeping all
   effective routes on original Poisson.
2. Verify the five candidate source implementations and scoring adapters are
   immutable and reproducible.
3. Run the reserved 500 exactly once using the frozen manifest and protocol.
4. Publish paired per-market Brier/Log Loss, Top-5 metrics, confidence
   intervals, multiplicity correction, denominators, and exclusions.
5. Build the prospective prediction ledger and begin collecting pre-kickoff
   forecasts before any production routing decision.


## Verification workflow

The research base branch now includes `research/**` as a pull-request target for the repository Verify workflow. This allows Type-check, regression tests, and build checks to run for this isolated draft PR without targeting production `main`.


## Five-market UI contract (2026-12-11)

The app presents exactly five independent market tabs: Home win, Away win, Over/Under 2.5, BTTS, and Exact Score Top-5. Over/Under 2.5 is one market tab because Under 2.5 is the exact complement of Over 2.5 for a coherent score distribution. Each tab has an independent saved engine preference. All effective production routes remain original Poisson until a candidate passes screening, one-time reserved confirmation, and prospective pre-kickoff confirmation. A market win never transfers to another market.
