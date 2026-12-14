# SportsDataHQ sample adapter

Research-only. The free sample validates structure and adapter behavior; it is not a training or backtest dataset.

## Run
```bash
python research/basketball/benchmark/normalize_sportsdatahq_odds.py --games games.csv --odds game_odds.csv --output normalized_t60.csv --audit adapter_audit.json
python -m unittest research/basketball/benchmark/test_normalize_sportsdatahq_odds.py -v
```

## Hard rules
- Join odds to games by game_id.
- Filter games to season_type=2 (regular season); exclude playoffs (season_type=3).
- Keep snapshot_type=snapshot only. Opening and closing are always excluded.
- Require captured_at. Never synthesize timestamps from minutes_before_start.
- Require non-empty total line and both total_over_odds and total_under_odds.
- Require captured_at <= scheduled start minus 60 minutes.
- Convert American prices (negative or >=100) to decimal; retain already-decimal values.
- Map season-end year 2025 to 2024-25 and 2026 to 2025-26.

## Purchase gate (checked 2026-12-14)
The vendor currently lists NBA Odds at USD 349 one-time, NBA History + Odds at USD 499, and NBA Complete at USD 799. Per-book open/close begins July 2020; the vendor says snapshots between are included in the odds package, but full intraday line history from 2020 is explicitly part of Complete. The public page does not enumerate exact season files or guarantee per-game T-60 snapshot coverage. Require the paid package manifest and written confirmation of 2024-25 and 2025-26 coverage plus snapshot density before purchase. No purchase is authorized.
