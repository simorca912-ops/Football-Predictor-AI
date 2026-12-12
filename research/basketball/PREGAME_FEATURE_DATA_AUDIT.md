# NBA Pregame Feature Data Audit

Date: 2026-12-12
Status: schema and initial coverage verified; feature joins still require unit/leakage tests.
Research only. No odds or production changes.

## Source tables and safe-use policy

| Table | Verified rows | Date/season coverage | Useful fields | Safe-use rule |
|---|---:|---|---|---|
| team_game_logs | 32,026 rows in 2014-2027 audited seasons | regular-season game coverage 2014-2027 | points, pace, ORtg/DRtg and team context | Use only earlier games; same-date freeze |
| player_game_logs | 849,227 | 1996-11-01 to 2026-12-10 | player/team/game IDs, minutes, points, FGA, FTA, assists, plus-minus, ORtg/DRtg, USG%, TS%, eFG%, pace, possessions | Use only player games strictly before target date; do not use target-game row |
| player_season_stats | 21,160 | 1997-2027 seasons | points, minutes, usage, TS%, eFG%, assists, ORtg/DRtg | Season aggregates may contain future games; use only completed prior seasons or recompute season-to-date from game logs |
| injury_report | 371,580 | 2018-12-17 to 2026-12-12 | report_time, game_id, player_id, team_id, status, reason, detail | Select latest report per player/game with report_time at or before fixed cutoff; never infer unreported = Available |
| schedule | 41,448 | 1996-11-01 to 2027-04-11 | game date/start time, teams, game type, playoff round/series, arena city/state | Use prior scheduled games for rest/load; current game start is cutoff anchor |
| game_rotations | 2,381,965 | historical seasons | player stints, in/out game-clock times, points, plus/minus | Actual target-game rotation is postgame leakage; use only previous games to estimate role/workload |
| player_game_status | 1,027,618 | 1997-2027 | game participation/status | Postgame information; never use target-game status as pregame availability |
| rosters_daily | 19,426 | 2026-11-05 to 2026-12-11 only | dated team-player membership, position, two-way status | Current-season support only; not a complete historical roster source |

## Injury-report timing audit

The timestamp columns are both `TIMESTAMP WITH TIME ZONE`; the audit now compares them as `TIMESTAMPTZ`. All 371,580 injury rows join to a scheduled game and are no later than the scheduled start across 10,143 games. After selecting the latest status per player/game at each cutoff:
- T-60 minutes: 90,520 latest player-game statuses, 9,940 games with any report, and 9,238 games with reports for both teams.
- T-6 hours: 69,824 latest player-game statuses, 9,044 games with any report, and 6,394 games with reports for both teams.

Latest T-60 status counts: Out 68,281; Questionable 10,067; Available 6,654; Probable 3,982; Doubtful 1,536. These are coverage counts, not proof that every player on every roster has a status report. Missing report rows must remain unknown, not be converted to Available.

## Proposed primary and sensitivity cutoffs

- Primary historical prediction snapshot: scheduled tip-off minus 60 minutes.
- Sensitivity snapshot: scheduled tip-off minus 6 hours.
- Each model receives the exact same snapshot and eligible game IDs within each cutoff cohort.
- For each game/player, select the latest injury report with report_time no later than that game's cutoff.
- Injury features are only eligible from the first season with archived reports; earlier games use a clearly labeled no-archived-injury cohort.

The T-60 minute cutoff is provisionally selected because preliminary coverage is higher (9,940/10,143 games have at least one archived report). It is not finalized until timezone semantics and snapshot selection are unit-tested.

## Feature engineering plan

### Team and schedule
- Build rest days and back-to-back from the schedule table, not from postgame team logs.
- Compute games played in previous 4/6/7 days from prior schedule rows.
- Build rolling team form (5/10/20), season-to-date, home/away splits and opponent-adjusted efficiency with strict one-game lag.
- Freeze all same-date features before any same-date results are appended.

### Player roles and top-two scorers
- Build each player's prior-only rolling 5/10 game statistics and season-to-date statistics from player_game_logs.
- Rank offensive contributors with a shrinkage blend of scoring, per-36 scoring, usage, minutes, TS/eFG, free-throw attempts, assists/creation, and reliable offensive impact fields.
- Record top-two scoring/usage shares, expected minutes and recent role.
- Use prior game rotations only to summarize earlier workload and rotation roles, never target-game stints.
- Use roster_daily only when its as_of_date is on/before the cutoff and the relevant date is covered. For earlier seasons, mark roster membership uncertainty and rely on verified prior appearances/injury report context.

### Injury and replacement
- Use archived pregame status snapshots only.
- Model Out/Questionable/Doubtful/Probable/Available as distinct statuses. Do not assume the same probability for all players or statuses.
- Estimate lost minutes/usage and replacement redistribution jointly; do not subtract a player's average points directly.
- When both top scorers are absent, use a joint scenario to avoid double-counting vacated possessions.
- If no reliable historical status probability exists, preserve uncertainty and widen intervals rather than inventing certainty.

### Travel and game context
- Arena city/state exists, but verified arena coordinates are not in the current schedule schema. Travel distance/time-zone features stay disabled until a reliable free coordinate source is validated.
- Playoff/series fields are available in schedule and may be used only as pregame observable variables, subject to ablation.

## Cohort design

1. Core cohort: all eligible games with team and schedule features.
2. Player-enhanced cohort: games with enough prior player history to estimate top-two roles.
3. Injury-enhanced cohort: games with a valid pre-cutoff injury snapshot; begins in 2019 season onward.
4. Current-roster cohort: only the recent 2027-season dates covered by rosters_daily.

All candidate comparisons must use the same game IDs within a cohort. Results from different cohorts must never be mixed as if directly paired.

The strict key audit found zero duplicate schedule game keys and zero duplicate player-game keys. It found 3,061 player logs without schedule matches: 30 rows from 2016-10-03 and 3,031 rows from 2019-09-30 through 2020-07-28. These are concentrated in preseason/exhibition and 2020 bubble-scrimmage periods; exclude unmatched rows from official regular-season feature histories unless separately reconciled. All injury rows match a schedule game.

## Next technical gates

1. Verify exact timestamp types/time zones and test injury report <= cutoff joins.
2. Verify player/team/game key uniqueness and team-change handling.
3. Test rolling feature calculations on hand-checked games with no same-day leakage.
4. Quantify feature missingness and cohort sizes by season.
5. Build canonical immutable pregame feature snapshots.
6. Only then start training the expanded model zoo.
