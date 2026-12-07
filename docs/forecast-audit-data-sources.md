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

## Current decision
- Start with TipsAudit for an external 1X2 fair-market benchmark only, subject to overlap and pre-kickoff snapshot verification.
- Validate XG Mind's DOI/mirror discrepancy before using xG.
- No source currently provides a fully free, clearly licensed, full-market historical odds archive that is automatically cleared for AI training and future commercial use. Do not fabricate missing markets.
