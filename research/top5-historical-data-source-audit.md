# Historical Football Archive Source Audit: Club Football Match Data

Status: candidate source only. Do not train or activate a model from this source until the raw files have been fetched, hashed, schema-checked, coverage-audited and leakage-audited.

## Candidate source

- Repository: https://github.com/xgabora/Club-Football-Match-Data
- Dataset card: https://huggingface.co/datasets/xgabora/club-football-match-data
- Research paper: Adam Gábor, "Club Football Match Data from 27 leagues worldwide, 2000-2025" (March 2025).
- Current repository README reports 238,858 match rows, with matches dated 28 July 2000 through 3 September 2026. It contains Matches.csv and EloRatings.csv. Dataset is described as MIT licensed. Verify the exact current LICENSE file and preserve attribution before use.

## Why this is useful

This source could materially expand the team's match-history archive beyond the frozen 933-match exploratory cohort. It covers 27 countries and 42 leagues and includes historical results, team identifiers/names, pre-match Elo snapshots and form fields. Coverage is not global and varies by league and season. Elo is available for only a subset of clubs.

## Strict feature allowlist

Use only after independent validation that the value was available before the target kickoff:
- Division, MatchDate, MatchTime, HomeTeam, AwayTeam
- FTHome and FTAway as labels for completed historical matches only
- HomeElo and AwayElo only if the associated rating snapshot date is strictly before the target kickoff and the source's temporal join can be reproduced
- Form3Home/Form5Home/Form3Away/Form5Away only as a cross-check; preferably recompute these from prior completed results in our own chronological pipeline
- Team names only after canonical identity mapping and ambiguity review

## Explicitly forbidden columns

Never load the following into any training feature matrix, model-selection objective, feature selection, calibration or ranking:
- All bookmaker odds: OddHome, OddDraw, OddAway, MaxHome, MaxDraw, MaxAway, Over25, Under25, MaxOver25, MaxUnder25, HandiSize, HandiHome, HandiAway, and any derived implied probabilities or bookmaker margin.
- All match-event or post-match statistics for the target fixture: shots, shots on target, fouls, corners, yellow cards, red cards, half-time scores/results, full-time score/result as features.
- All six cluster columns C_LTH, C_LTA, C_VHD, C_VAD, C_HTB, C_PHB until independently proven to be generated only from pre-match variables. The paper says clustering used shot efficiency, possession dominance, fouls, tempo/total shots and Elo differential. Since several are match-time/post-match variables, these cluster labels are presumed leakage and forbidden.
- Any derived feature computed from the target match or any match after the forecast cutoff.

## Mandatory data validation

1. Download both CSV files into a research-only data folder. Do not commit raw data to the app repository unless storage, license and privacy checks explicitly approve it.
2. Record source URL, retrieval timestamp, Git commit SHA, file size and SHA-256.
3. Parse headers and row counts. Verify that the two CSVs are separate schemas and do not assume a merged Hugging Face viewer works; the public viewer currently reports a schema cast error because the files have different columns.
4. Report row counts by country/division/season/year, missing score rate, duplicate fixture rate, team-name cardinality, Elo coverage and form coverage.
5. Verify scores are integers >=0; flag abandoned, postponed, neutral-site and duplicate matches where identifiable.
6. Convert match date/time from the documented CET-1 convention carefully. Resolve daylight-saving ambiguity and preserve original raw values.
7. Recompute all rolling team form features using only earlier completed matches, strictly before the six-hour pre-kickoff cutoff. Do not trust precomputed Form3/Form5 until spot-checked.
8. For Elo, join the latest snapshot strictly earlier than the cutoff, never the nearest snapshot if it falls after kickoff.
9. Keep promoted/relegated teams and cross-division matches separate or explicitly model the uncertainty of team-strength transfer.
10. Build a league-season coverage matrix before fitting anything. Report unsupported competitions honestly.

## Recommended research use

- First use this source for historical results and chronological team histories, not to assume it supplies every advanced metric.
- Recompute attack/defence, scoring/conceding, home/away form, totals, BTTS tendency, and rest days from prior results.
- Use Elo as an optional independent strength feature where timestamp validation succeeds.
- Test whether the six-cluster idea adds value only by rebuilding clusters from pre-match features. Never reuse the published cluster probabilities as-is.
- Keep a separate source-specific test cohort and compare models on identical fixtures.

## Current status

No raw data has yet been downloaded into the project, no source rows have been ingested, and no performance gain is claimed. The next safe step is a research-only ingestion and coverage-audit script, followed by data-quality review before model training.
