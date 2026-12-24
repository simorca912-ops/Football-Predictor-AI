#!/usr/bin/env python3
import datetime as dt, unittest
from importlib.machinery import SourceFileLoader
M = SourceFileLoader("espn_upcoming", ".github/scripts/collect-espn-upcoming-fixtures.py").load_module()
UTC=dt.timezone.utc
NOW=dt.datetime(2026,12,24,12,0,tzinfo=UTC)

def event(event_id="1", date="2026-12-25T12:00:00Z", state="pre", completed=False):
    return {"id":event_id,"date":date,"status":{"type":{"state":state,"completed":completed,"name":state}},
            "competitions":[{"competitors":[
                {"homeAway":"home","team":{"id":"10","displayName":"Home"}},
                {"homeAway":"away","team":{"id":"20","displayName":"Away"}}]}]}

class UpcomingCollectorTests(unittest.TestCase):
    def test_future_fixture_is_normalized(self):
        row=M.parse_upcoming("eng.1",event(),NOW,48)
        self.assertEqual(row["eventId"],"1")
        self.assertEqual(row["homeTeamId"],"10")
        self.assertEqual(row["league"],"eng.1")
    def test_completed_live_and_past_events_are_excluded(self):
        self.assertIsNone(M.parse_upcoming("eng.1",event(completed=True),NOW,48))
        self.assertIsNone(M.parse_upcoming("eng.1",event(state="in"),NOW,48))
        self.assertIsNone(M.parse_upcoming("eng.1",event(state="canceled"),NOW,48))
        self.assertIsNone(M.parse_upcoming("eng.1",event(state="unknown"),NOW,48))
        self.assertIsNone(M.parse_upcoming("eng.1",event(date="2026-12-24T11:00:00Z"),NOW,48))
    def test_horizon_and_missing_ids_are_excluded(self):
        self.assertIsNone(M.parse_upcoming("eng.1",event(date="2026-12-28T12:00:00Z"),NOW,48))
        bad=event();bad["competitions"][0]["competitors"][0]["team"]["id"]=None
        self.assertIsNone(M.parse_upcoming("eng.1",bad,NOW,48))
    def test_naive_timestamps_are_excluded(self):
        self.assertIsNone(M.parse_upcoming("eng.1",event(date="2026-12-25T12:00:00"),NOW,48))
    def test_collection_deduplicates_event_ids_across_leagues(self):
        class Response:
            def __init__(self,payload): self.payload=payload
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def read(self): return b""
        def opener(req,timeout=25):
            class JsonResponse(Response):
                pass
            return __import__("io").BytesIO(__import__("json").dumps({"events":[event()]}).encode())
        result=M.collect(["eng.1","esp.1"],NOW,24,0,opener=opener)
        self.assertEqual(result["fixture_count"],1)
        self.assertEqual(result["completed_match_count"],0)
        self.assertFalse(result["odds_fields_read"])

    def test_completed_scores_are_collected_separately(self):
        past=event(event_id="old",date="2026-12-23T12:00:00Z",state="post",completed=True)
        past["competitions"][0]["competitors"][0]["score"]="2"
        past["competitions"][0]["competitors"][1]["score"]="1"
        row=M.parse_completed("eng.1",past,NOW)
        self.assertEqual(row["eventId"],"old")
        self.assertEqual(row["homeFT"],2)
        self.assertEqual(row["awayFT"],1)
        self.assertIs(row["completed"],True)
        self.assertIsNone(M.parse_completed("eng.1",event(),NOW))

if __name__ == "__main__": unittest.main()
