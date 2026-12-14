# SportsDataHQ sample adapter

Research-only. The free sample validates structure and adapter behavior; it is not a training or backtest dataset.

## Run
```bash
python research/basketball/benchmark/normalize_sportsdatahq_odds.py --games games.csv --odds game_odds.csv --output normalized_t60_quotes.csv --line-output normalized_t60_lines.csv --audit adapter_audit.json
python -m unittest research/basketball/benchmark/test_normalize_sportsdatahq_odds.py -v
```

## Hard rules
- Join odds to games by game_id.
- Filter games to season_type=2 (regular season); exclude playoffs (season_type=3).
- Keep snapshot_type=snapshot only. Opening and closing are always excluded.
- Require captured_at. Never synthesize timestamps from minutes_before_start.
- Produce a separate T-60 line file when a timestamped regular-season snapshot has a non-empty `total` and is at least 60 minutes before tipoff.
- Produce a separate paired-price file only when both `total_over_odds` and `total_under_odds` are valid in that same T-60 snapshot.
- A line-only snapshot is valid for line research, but is not a priced quote and must never enter ROI/M5.
- Require captured_at <= scheduled start minus 60 minutes for both outputs.
- Convert American prices (negative or >=100) to decimal; retain already-decimal values.
- Map season-end year 2025 to 2024-25 and 2026 to 2025-26.

## Package distinction and coverage (checked 2026-12-14)
The vendor catalog distinguishes these NBA tiers:
- **NBA Odds: USD 349 one-time.** Games, per-book game odds and consensus close. This is the minimum package matching our current total-odds experiment.
- **NBA History + Odds: USD 499 one-time.** Adds play-by-play and player game stats. The user's described sample includes `plays.csv` and `player_game_stats.csv`, so its file set resembles this larger tier.
- **NBA Complete: USD 799 one-time.** Adds player props and explicitly advertises full intraday line history.

The DunkAPI season coverage page lists:
- 2024-25: 8 books.
- 2025-26: 7 books.

This confirms those seasons appear in the provider's published coverage description, but it does **not** prove that every regular-season game has a timestamped snapshot at or before T-60. The vendor's package page says the odds rows include open, close and snapshots between, and that a manifest with row counts/checksums is included. The public page does not publish a per-season manifest or a guaranteed T-60 coverage percentage.

Before purchase, request from the vendor:
1. The exact `manifest.json` for the NBA Odds ($349) tier, or a written season/file inventory for 2024-25 and 2025-26.
2. Counts of regular-season games by season with at least one `snapshot` row having non-empty `captured_at`, non-empty `total_over_odds`, non-empty `total_under_odds`, and `minutes_before_start >= 60`.
3. Confirmation that the snapshot rows and paired total prices are included in the $349 NBA Odds tier, not only the $799 Complete tier.
4. A small representative extract showing snapshot density and the exact columns.

Do not infer exact T-60 price availability from opening/closing coverage or the number of books. The analyzed sample has T-60 snapshots with the total line but no Over/Under prices; closing prices are captured around T-9 and are not substitutes for T-60 prices. M5 must not consume T-60 OU prices unless the vendor confirms the exact fields are present in snapshot rows in the $349 tier and a coverage manifest proves it. Ask the vendor explicitly: “Does the $349 NBA Odds package populate `total_over_odds` and `total_under_odds` on `snapshot` rows, or are those fields populated only on `closing` rows? Please provide a per-season regular-season coverage file/manifest with counts of snapshots at least 60 minutes before tipoff that contain the total line and both prices.” Do not purchase until the requested evidence is satisfactory and the user explicitly approves. No purchase is authorized by this note.

## Sources
- https://sportsdatahq.com/datasets/nba-historical-closing-lines-dataset
- https://sportsdatahq.com/data-packages
- https://dunkapi.com/data/nba-odds-history
