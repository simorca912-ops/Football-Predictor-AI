# Forecast Audit v1 — Data Source Review

Reviewed 2026-12-07. No raw source files have been imported and no outcomes have been joined yet.

## Odds

### A. TipsAudit public track record — preferred no-cost 1X2 source
- Public GitHub dataset: https://github.com/tipsaudit/track-record-public
- License: CC-BY-4.0; attribution required.
- Contains: kickoff UTC, league/country, home/away, 1X2 result, fair (de-vigged) home/draw/away probabilities, Pinnacle prices, other bookmaker prices, record hash, and teams_reversed_after_logging.
- Limitation: 1X2 only. It does not contain full-time score, O/U 2.5 or BTTS odds. The score must be joined from an independent results source. Reject void rows and every row with teams_reversed_after_logging=1.
- Timing: prefer immutable daily data/track-<UTC>.json snapshots that demonstrably existed before kickoff. The monthly CSV alone does not expose every timestamp needed to prove that a specific price was available pre-kickoff.
- Use the fair probabilities directly; do not de-vig them a second time. If raw decimal prices are used instead, remove overround consistently.

### B. Football-Data.co.uk — useful research reference, not cleared for product training
- Free CSV archives across major European leagues and many seasons, with match results and bookmaker odds.
- Important limitation: the source's own terms state private-individual use and exclude commercial products and AI/data-training products using automated bots/scrapers. Do not use this source to train the app or any monetized derivative without written permission.
- Its columns and coverage vary by season; closing odds are not uniformly available for all markets and all years.

### C. Football-Charts historical odds — complete-market paid alternative
- Advertises 2020/21–2025/26 historical opening/closing odds, 1X2, totals, BTTS and correct-score markets; bulk archives are paid, with free Germany 2 and Estonia samples.
- Free/public API tier is not the full historical odds archive. Commercial app use requires the commercial API plan or suitable data license.
- Useful if a paid archive is acceptable; not a free full-archive solution.

### D. Footiqo historical odds — paid alternative
- Advertises 30,000+ matches, 19 bookmakers, five pre-match market families including 1X2, totals and BTTS, from 2015/16.
- Full archive is premium. Confirm license and commercial/AI-training rights before purchase or use.

## xG

### A. XG Mind public archive — preferred candidate, pending validation
- Public GitHub mirror claims CC-BY-4.0 and provides match date, league, home/away names, scores, xG home/away and match statistics.
- Important validation issue: the GitHub README currently describes 25,192 xG fixtures, while the Harvard Dataverse catalog entry for the cited DOI describes 4,000 fixtures (3,811 with non-null xG). We must download the exact DOI release and mirror, compare hashes/schema/row counts, and establish which version the license applies to before adoption.
- Match xG from the target match is post-match data and MUST NOT be used as a pre-match feature. Only xG from earlier matches may be aggregated into each team's prior rolling xG state.

### B. 11footy dataset — large, but non-commercial restriction
- Advertises roughly 115,000 matches, events, shots with xG, lineups and stats.
- License is CC-BY-NC 4.0 (non-commercial); not suitable for a future monetized app unless separately licensed.

## Exact fixture matching

1. Preserve original source rows and SHA-256 hashes; never overwrite them.
2. Match on competition/league ID + season + UTC kickoff date + home team + away team.
3. Normalize Unicode (NFKD), case, whitespace, punctuation and common club abbreviations only as a candidate key; maintain a human-reviewed alias table for official team names.
4. Require home/away orientation to match. Reject swapped teams unless the source explicitly confirms the logged orientation and it can be safely reconciled; TipsAudit's reversed flag must be zero.
5. Require exact UTC calendar date for automatic acceptance. A one-day discrepancy, neutral venue, postponed match, duplicate fixture or ambiguous team alias goes to manual review and is excluded until resolved.
6. Store match method (exact, alias, manual, rejected), confidence, source row IDs and reviewer decision.
7. For Odds, require a timestamp or immutable snapshot proving the quote existed before kickoff. Closing odds may be used only if their capture time is pre-kickoff; never use post-kickoff prices.
8. For xG, join completed earlier matches to team histories and compute rolling features strictly before the target UTC date. The target match's own xG is label-side only.

## Actual file scan and join feasibility (2026-12-07)
The current public CSV files were fetched and scanned, without using their results to train or evaluate any model:
- TipsAudit CSV blob SHA-256 is recorded by GitHub blob SHA 68a8cde7e5b3df2e1f39a6aa6754d9d2acbf89c4; 9,663 rows across 87 league labels, kickoff range 2026-06-11 through 2026-11-30; 64 void rows and 7 rows flagged as reversed after logging. Reject both categories.
- XG Mind CSV blob SHA is 3e6277e8e8e4f280200ad732854729d0104a7882; 25,338 rows, 82 league labels, all rows in this file had non-null home/away xG, date range 2023-01-18 through 2026-11-07.
- A conservative exact normalized join on league label + UTC date + home + away found 2,449 non-void, non-reversed TipsAudit fixtures matching XG Mind rows across 27 league labels. This is source-to-source overlap only; it is NOT a count of matches with the app's baseline lambdas.
- Exact normalized overlaps in selected competitions: Premier League 85, La Liga 93, Serie A 95, Bundesliga 78, Ligue 1 74, UEFA Champions League 68, Eredivisie 88, Primeira Liga 67, Süper Lig 69.
- Saudi Pro League needs a manual league alias: XG Mind groups some Saudi and UAE fixtures under the generic label Pro League. Do not auto-join that competition until country/team aliases have been reviewed.
- XG Mind's README describes a 30-day publication lag. For historical walk-forward xG features, only use xG from fixtures at least 30 days before the target UTC date unless a timestamped earlier publication proof is available.
- The XG Mind repository mirror's current README describes 25,338 xG rows, while the Harvard Dataverse catalog page for its cited DOI describes 4,000 fixtures (3,811 with xG). Treat the DOI release and live mirror as different versions until the exact DOI files are retrieved and compared.

## Current decision
- TipsAudit is the best no-cost CC-BY-4.0 candidate found for 1X2 fair probabilities only. To prove the quote existed pre-kickoff, use immutable daily snapshots and record hashes; reject void/reversed rows. The 2,449 cross-source matches are a useful feasibility signal, not a completed model join.
- XG Mind is the best no-cost xG candidate found, but its version/count discrepancy and 30-day publication lag must be documented in the frozen source manifest before it is admitted.
- There is still no fully free, clearly licensed, full-market historical odds archive found that is automatically cleared for AI training and future commercial use. Do not fabricate missing O/U, BTTS or exact-score odds.
