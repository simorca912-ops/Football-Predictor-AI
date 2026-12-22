# First-Half Goal Research Archive

Status: research scaffold only. No populated historical HT cohort or trained first-half model exists yet.

## Purpose
Build a verified, time-aware dataset for exactly one binary target:
- `first_half_total_goals >= 1`: at least one goal before half-time.
- `first_half_total_goals == 0`: 0-0 at half-time.

This is a standalone first-half study. It is not HT/FT, does not predict the final result, and must not restore the retired HT/FT app feature or modify the production Poisson engine.

## Candidate data provider and plan limits
Football Soccer API is the current licensed-source candidate for review:
- Its documentation describes historical match rows with half-time home/away scores and per-competition/per-season field coverage.
- Its current pricing page says the free key is limited to yesterday's completed results. Historical seasons are behind the Archive plan (listed at USD 49/month).
- The free `/v1/coverage` endpoint can be used to inspect season/competition field fill rates before deciding whether a paid historical evaluation is worthwhile.
- Do not assume the provider's archive can be downloaded in bulk. Its acceptable-use policy permits building models and storing data needed for one's own work, but prohibits republishing the archive in bulk as a competing feed. Confirm any planned historical extraction/backtest volume with the provider first.
- Do not subscribe, incur charges, or create an account on the user's behalf. No API key is stored in this repository. If a key is later used, keep it server-side as a secret and never commit it, expose it in a browser/mobile app, or paste it into source files.

Provider documentation to re-check before implementation:
- https://footballsoccerapi.com/pricing
- https://footballsoccerapi.com/documentation/historical-data
- https://footballsoccerapi.com/documentation/coverage
- https://footballsoccerapi.com/acceptable-use

ESPN's undocumented endpoints remain an unapproved fallback only. Do not run the existing ESPN collector unless reuse is confirmed to be permitted. Respect 403/429 responses; never bypass access controls or rate limits.

## Required record identity
Every match must be uniquely identified by provider, provider event ID, league/competition ID, season, kickoff timestamp, home team ID and away team ID. Never join solely by team names or date.

## Label extraction and validation
1. Read the provider's explicit half-time home and away goal fields.
2. Validate both as non-negative integers.
3. Where second-half and full-time scores are available, reconcile the half scores against the final score.
4. Keep the provider's half-time source/provenance field where available.
5. Missing, ambiguous, or unreconciled half-time labels remain null and are excluded from training. Never convert missing to 0.
6. Exclude abandoned, awarded, void, extra-time-only, and unresolved fixtures unless a separately reviewed rule explicitly handles them.

## Leakage prevention and feature allowlist
Every prediction row must have a frozen `prediction_created_at_utc` strictly before kickoff and a snapshot/hash of the inputs available at that time.
Allowed pre-match features may include only information available before kickoff, such as prior match form, prior first-half goal rates, team home/away splits, league baseline, rest and confirmed lineups if available pre-kickoff.
Forbidden in features, training-time selection, ranking, calibration and thresholds: final score, half-time score, match events, post-kickoff statistics, odds/prices, implied probabilities and quota fields. Odds endpoints must not be queried for this experiment.

## Coverage gate before training
Report by league and season:
- fixtures enumerated and completed
- verified HT labels, missing labels and ambiguous labels
- label balance (0-0 vs 1+)
- duplicate IDs and identity conflicts
- source provenance and timestamp validity
- pre-kickoff feature completeness

Do not train until coverage is measured and reviewed. The historical 600/2,500 full-time cohorts are not HT-labelled cohorts and must not be relabelled or reused as if they contain HT outcomes.

## Benchmark plan after data gate
Use chronological train/validation/test splits and walk-forward evaluation. Every candidate must be scored on exactly the same verified matches and the same pre-kickoff information cutoff.

Compare:
- A: frozen original Poisson-derived first-half baseline, isolated from production.
- B: first-half-only residual learner.
- C: first-half-only team attack/defence memory with league shrinkage.
- D: C plus first-half-only probability calibration.
- Simple controls: league prior and a first-half scoring-rate baseline.

Metrics: accuracy, precision/recall for both classes (1+ goal and 0-0), confusion matrix, Brier, log loss, ECE, coverage/abstention and confidence intervals. Threshold selection uses validation only and is frozen before test. Report per-league and per-season results, not only one pooled percentage.


## Replayable pre-kickoff feature snapshots

A SHA-256 digest alone proves whether two snapshots match; it cannot reconstruct the model inputs. Before training or comparing candidate engines, persist the actual feature values in the separate `feature-snapshot-schema.csv` ledger:
- One row per `prediction_id` and `feature_key`, with exactly one typed value field populated (numeric, text, or boolean).
- Record the source provider/record, when the source observation occurred, when it became available, and the historical window used.
- Every source availability timestamp must be no later than the prediction timestamp; every observation/window endpoint must also be no later than the prediction timestamp.
- Canonicalize and sort the complete feature rows, then compute the SHA-256 digest stored in the prediction ledger. Recompute it before every replay and reject mismatches.
- Do not store odds, implied probabilities, prices, final scores, half-time scores, events or post-kickoff statistics as model features.
- Use the same feature snapshot for every engine on the same fixture and information cutoff. Engine-specific derived values must be reproducible from that shared frozen input.

The research-only `scripts/first-half-feature-snapshot-store.ts` now implements canonical sorting, SHA-256 generation, typed-value and provenance checks, pre-prediction timestamp/window guards, append-only CSV persistence, digest matching and idempotent retry handling. Dedicated tests cover stable ordering, future-data leakage, invalid provenance, duplicate keys, conflicting typed values, invalid windows, digest mismatch, conflicting retries and stale locks. This writer remains separate from the prediction-ledger writer: it is not automatically called by `appendFirstHalfPrediction`, and no populated feature archive exists. A future orchestration step must write the snapshot first and then persist the returned digest with the frozen prediction. No historical feature collection or model replay has yet been performed.

## Safety / release
Research-only. No app UI restoration, no production engine changes, no activation, merge, or deployment without explicit approval and credible out-of-sample and prospective evidence.

## Immutable prediction and evaluation ledgers

Keep pre-kickoff predictions separate from post-match labels:
- `prediction-ledger-schema.csv` records fixture identity, engine/version, prediction timestamp, feature cutoff, feature snapshot hash, first-half lambdas and the two complementary probabilities. It contains no outcome or price fields.
- `evaluation-ledger-schema.csv` stores the verified half-time label separately, keyed to the frozen prediction ID. Never edit the original prediction row after kickoff.
- Enforce in code: `prediction_created_at_utc < kickoff_utc` and `feature_data_cutoff_utc <= prediction_created_at_utc`. Timestamps must be valid UTC instants in strict ISO format. Reject any prediction whose snapshot cannot be proven to predate kickoff.
- Validate the complete fixture identity on both prediction and evaluation records: provider, event ID, league, season, kickoff, home team ID and away team ID. A result may only be attached when every identity field matches the frozen prediction.
- One fixture may have one prediction per engine/version, but the same exact fixture cohort and information cutoff must be used for every engine in a comparison.

## Ledger validation status

Pure validators cover the complete frozen prediction record, duplicate provider-event/engine/version keys, and verified post-kickoff evaluation labels matched to the prediction ID and full fixture identity. The dedicated research-only writer invokes these validators before appending and protects both ledgers with one atomic directory lock. The repository regression suite, type-check and build, frozen snapshot A/B/C audit, model walk-forward audit and historical full-time 600 export all passed in GitHub Actions on HEAD `b477d114a4e4dbde841a802f710dfc4557b5749b`, including the additional stale-lock, corrupted persisted-value and mismatched-evaluation-identity tests. This is code-level validation only: the writer has not been exercised against a real archive and still requires a separate code review before operational use.

## Additional label integrity guard

The archive validator accepts exactly two score segments per team. Rows containing extra-time or penalty score segments are not silently interpreted as the two regulation halves. They must be reviewed separately or excluded. A summary request that fails is not written as a completed archive row, so the next collector run can retry it without creating a false missing-label record.


## Archive duplicate and CSV safeguards

The research collector parses existing CSV records with quoted-field, escaped-quote and embedded-newline handling. Before appending, it validates every stored fixture identity and refuses to proceed if the header, row shape, identity or provider-event mapping is inconsistent. Deduplication uses the complete fixture identity (provider, event ID, league, season, kickoff and both team IDs). Reuse of one provider event ID for a different identity is reported as a conflict and skipped. Coverage counts are based on unique completed fixtures, not duplicate scoreboard appearances.

This collector remains a single-process append workflow, not a concurrency-safe archive writer. Do not run overlapping collector instances against the same output file. The separate prediction/evaluation ledger writer has its own lock and retry/idempotency tests, but it does not make the archive collector concurrency-safe.


## Append-only ledger writer status

A research-only writer now exists at `scripts/first-half-ledger-store.ts`. Prediction and evaluation appends share an atomic directory lock; the writer validates incoming records and all existing rows, enforces unique prediction IDs and fixture/engine/version keys, and treats an exact retry as idempotent. Evaluation writes require exactly one matching frozen prediction and a verified post-kickoff HT label. Both files are append-only; the evaluation writer never edits the prediction ledger.

The lock is fail-closed: if another writer is active, or a prior process crashed and left the lock directory, the call refuses to write. A stale lock requires manual inspection and removal. This is intentionally safer than automatically stealing a lock. The writer has not been executed against any real archive and is not wired into app or production paths.


### Snapshot integrity and write ordering

The feature snapshot SHA-256 binds the prediction ID, exact prediction creation timestamp, and canonicalized feature rows. Each feature also requires source availability to be no earlier than source observation, and both timestamps must be no later than the prediction timestamp. `scripts/first-half-prediction-with-snapshot.ts` is the research-only write coordinator: it persists the snapshot first, then writes the immutable prediction with the returned digest. A snapshot validation/write failure therefore prevents prediction persistence. If prediction persistence fails after a successful snapshot write, an orphan snapshot may remain; an exact retry is idempotent and can complete the prediction write. This is intentionally fail-closed, not a cross-file atomic transaction.
