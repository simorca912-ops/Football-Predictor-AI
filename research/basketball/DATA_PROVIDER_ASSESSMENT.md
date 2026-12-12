# NBA Data Provider Assessment — Initial Desk Review

Review date: 2026-12-12
Status: Preliminary desk review only. No provider connected or credentials requested.

## Decision summary
Do not lock a production provider yet. BALLDONTLIE is the strongest currently documented low-friction candidate for an initial technical proof because its NBA API has a published OpenAPI reference, historical game coverage claims, and explicit tier/endpoint information. Its free tier is insufficient for serious modeling. GOAT currently lists $39.99/month and includes advanced/team/player stats, box scores, lineups and other features. This is a candidate price, not a purchase recommendation or approval.

Sportradar is the higher-confidence licensed/official-source candidate for full-depth NBA feeds, but pricing and access must be established before considering it.

NBA.com Stats and official injury reports are useful reference/verification sources. Public stats endpoints/wrappers must be treated as potentially undocumented and operationally fragile until tested. Official NBA injury reports are valuable for timestamped availability verification.

DunkAPI advertises a large historical archive, play-by-play, box scores, ratings and daily injury captures. Its exact licensing, terms, cost and data provenance require validation before use.

## Comparison

| Provider/source | Useful coverage | Limitations / risks | Initial disposition |
|---|---|---|---|
| NBA.com Stats + official injury report | Official statistical reference; official injury reports and participation designations | Public endpoints may be undocumented; access stability and historical as-of snapshots need testing | Verification/reference source |
| BALLDONTLIE | Published REST/OpenAPI; games and core entities free; paid tiers include player stats/injuries; GOAT adds advanced/team stats, box scores, lineups | Free tier lacks core player stats; GOAT subscription needed for deep model inputs; documented request caps | Leading candidate for proof of concept, subject to coverage/terms test |
| Sportradar NBA v8 | Licensed official-source feed family: schedule, standings, game feeds, teams, players, injuries and advanced/live data | Requires server-side API key; trial/production access and pricing need validation | Premium benchmark/candidate |
| DunkAPI | Advertises historical game data from 2003-04, box scores, play-by-play, ratings and daily injury captures | Vendor claims need independent completeness, licensing, freshness, and schema validation | Secondary candidate pending diligence |

## Required provider acceptance tests
A provider must pass all of the following before integration:
1. NBA regular-season and playoff coverage with stable game IDs and season typing.
2. Historical game/box-score completeness across multiple seasons.
3. Team and player identifiers that remain stable across seasons/trades.
4. Required pregame features: team game logs, possessions/pace, offensive and defensive efficiency, shooting and turnover/rebound/free-throw factors.
5. Injury/availability reports with source timestamp and status history where available.
6. Ability to reconstruct an as-of-pregame dataset; never backfill future knowledge into historical predictions.
7. Documented rate limits, pricing, retention, and permitted use.
8. Clear missing/null semantics and pagination behavior.
9. A repeatable sample audit against NBA.com official records.
10. No requirement to use sportsbook odds for any model feature.

## Suggested minimum dataset
- Game schedule/results, quarter scores, overtime marker, venue/home-away.
- Team box scores and advanced team metrics.
- Player game logs, minutes and participation status where explicitly supplied.
- Injury report status and report timestamp.
- Rest days, back-to-back, travel distance/time-zone change (derived only from schedule and team venue).
- Provenance fields: provider, fetched_at, source_updated_at, source_record_id, schema_version, completeness flags.

## Model-development implications
Start with team-level game prediction, not player props. NBA totals and moneyline require stable possession and efficiency data. Player availability can be a later feature only after historical status snapshots are validated. Avoid hard-coded injury penalties or assumed player impact.

## Next action
Run a small, non-production sample comparison of BALLDONTLIE, NBA.com reference records and one premium provider's trial/sample (if available). Do not create paid subscriptions or configure credentials without explicit user action. Report coverage and missingness before selecting a provider.
