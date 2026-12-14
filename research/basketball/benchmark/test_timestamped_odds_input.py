import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import pandas as pd

SCRIPT = Path(__file__).with_name("validate_timestamped_odds_input.py")


class TimestampedOddsValidatorTests(unittest.TestCase):
    def run_validator(self, frame):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        source = root / "odds.csv"
        output = root / "audit.json"
        frame.to_csv(source, index=False)
        result = subprocess.run(
            [sys.executable, str(SCRIPT), "--input", str(source), "--output", str(output)],
            capture_output=True, text=True
        )
        report = json.loads(output.read_text())
        tmp.cleanup()
        return result.returncode, report

    def base(self):
        return pd.DataFrame([
            ["2024-25","game-1","2025-01-01T17:00:00Z","2025-01-01T18:00:00Z","BookA","total","over",220.5,1.91,"prematch"],
            ["2024-25","game-1","2025-01-01T17:00:00Z","2025-01-01T18:00:00Z","BookA","total","under",220.5,1.91,"prematch"],
        ], columns=[
            "season","game_id","snapshot_time_utc","scheduled_start_utc",
            "bookmaker","market","selection","line","decimal_odds","phase"
        ])

    def test_valid_paired_t_minus_60_quotes_pass(self):
        code, report = self.run_validator(self.base())
        self.assertEqual(code, 0)
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["eligible_games"], 1)
        self.assertEqual(report["paired_total_quote_keys"], 1)

    def test_quote_after_t_minus_60_fails_closed(self):
        frame = self.base()
        frame["snapshot_time_utc"] = "2025-01-01T17:01:00Z"
        code, report = self.run_validator(frame)
        self.assertEqual(code, 2)
        self.assertEqual(report["status"], "FAIL_CLOSED")
        self.assertEqual(report["eligible_rows"], 0)

    def test_inplay_quote_fails_closed(self):
        frame = self.base()
        frame["phase"] = "inplay"
        code, report = self.run_validator(frame)
        self.assertEqual(code, 2)
        self.assertGreater(report["rejection_counts_nonexclusive"]["non_prematch"], 0)

    def test_duplicate_quote_fails_closed(self):
        frame = pd.concat([self.base(), self.base()], ignore_index=True)
        code, report = self.run_validator(frame)
        self.assertEqual(code, 2)
        self.assertGreater(report["duplicate_rows_on_quote_key"], 0)


if __name__ == "__main__":
    unittest.main()
