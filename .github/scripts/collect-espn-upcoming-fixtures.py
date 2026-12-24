#!/usr/bin/env python3
"""Read-only ESPN upcoming fixture collector. Research-only; no predictions or writes to production."""
import argparse, datetime as dt, json, time, urllib.parse, urllib.request

BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard"
UA = "Mozilla/5.0 (compatible; FootballResearchProspectiveCollector/1.0)"

def get_json(url, opener=urllib.request.urlopen):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with opener(req, timeout=25) as response:
        return json.load(response)

def parse_upcoming(league, event, now_utc, horizon_hours=48):
    status = (event.get("status") or {}).get("type") or {}
    state = str(status.get("state") or "").lower()
    name = str(status.get("name") or "").lower()
    if status.get("completed") is True or state in ("post", "in", "canceled", "cancelled", "postponed", "suspended") or any(x in name for x in ("cancel", "postpon", "suspend", "abandon")):
        return None
    if state and state not in ("pre", "scheduled"):
        return None
    comp = (event.get("competitions") or [{}])[0]
    competitors = comp.get("competitors") or []
    home = next((x for x in competitors if x.get("homeAway") == "home"), {})
    away = next((x for x in competitors if x.get("homeAway") == "away"), {})
    kickoff_raw = event.get("date")
    if not kickoff_raw:
        return None
    kickoff = dt.datetime.fromisoformat(kickoff_raw.replace("Z", "+00:00"))
    if kickoff.tzinfo is None:
        return None
    kickoff = kickoff.astimezone(dt.timezone.utc)
    now = now_utc.astimezone(dt.timezone.utc)
    if kickoff <= now or kickoff > now + dt.timedelta(hours=horizon_hours):
        return None
    event_id = str(event.get("id") or "")
    home_id = str((home.get("team") or {}).get("id") or "")
    away_id = str((away.get("team") or {}).get("id") or "")
    if not event_id or not home_id or not away_id:
        return None
    return {
        "source": "ESPN", "eventId": event_id, "date": kickoff.isoformat(),
        "league": league, "homeTeamId": home_id, "awayTeamId": away_id,
        "homeTeam": (home.get("team") or {}).get("displayName"),
        "awayTeam": (away.get("team") or {}).get("displayName"),
        "status": status.get("name") or status.get("state"),
        "neutralSite": comp.get("neutralSite"),
    }

def parse_completed(league, event, now_utc):
    status = (event.get("status") or {}).get("type") or {}
    if status.get("completed") is not True:
        return None
    comp = (event.get("competitions") or [{}])[0]
    competitors = comp.get("competitors") or []
    home = next((x for x in competitors if x.get("homeAway") == "home"), {})
    away = next((x for x in competitors if x.get("homeAway") == "away"), {})
    try:
        home_ft, away_ft = int(home.get("score")), int(away.get("score"))
    except (TypeError, ValueError):
        return None
    kickoff_raw = event.get("date")
    if not kickoff_raw:
        return None
    kickoff = dt.datetime.fromisoformat(kickoff_raw.replace("Z", "+00:00"))
    if kickoff.tzinfo is None:
        return None
    kickoff = kickoff.astimezone(dt.timezone.utc)
    if kickoff >= now_utc.astimezone(dt.timezone.utc):
        return None
    event_id = str(event.get("id") or "")
    home_id = str((home.get("team") or {}).get("id") or "")
    away_id = str((away.get("team") or {}).get("id") or "")
    if not event_id or not home_id or not away_id:
        return None
    return {"source":"ESPN","eventId":event_id,"date":kickoff.isoformat(),
            "league":league,"homeTeamId":home_id,"awayTeamId":away_id,
            "homeTeam":(home.get("team") or {}).get("displayName"),
            "awayTeam":(away.get("team") or {}).get("displayName"),
            "homeFT":home_ft,"awayFT":away_ft,"status":status.get("name"),"completed":True}

def collect(leagues, now_utc, horizon_hours=48, delay=0.1, opener=urllib.request.urlopen, recent_days=7):
    upcoming, completed, failures = [], [], []
    seen_upcoming, seen_completed = set(), set()
    now = now_utc.astimezone(dt.timezone.utc)
    days = sorted({(now + dt.timedelta(days=i)).date() for i in range((horizon_hours // 24) + 2)} |
                  {(now - dt.timedelta(days=i)).date() for i in range(recent_days)})
    for league in leagues:
        for day in days:
            query = urllib.parse.urlencode({"dates": day.strftime("%Y%m%d"), "limit": 500})
            url = BASE.format(league=urllib.parse.quote(league, safe="")) + "?" + query
            try:
                payload = get_json(url, opener=opener)
                for event in payload.get("events", []):
                    future = parse_upcoming(league, event, now, horizon_hours)
                    if future and future["eventId"] not in seen_upcoming:
                        seen_upcoming.add(future["eventId"])
                        upcoming.append(future)
                    past = parse_completed(league, event, now)
                    if past and past["eventId"] not in seen_completed:
                        seen_completed.add(past["eventId"])
                        completed.append(past)
            except Exception as exc:
                failures.append({"league": league, "date": day.isoformat(), "error": str(exc)})
            time.sleep(delay)
    upcoming.sort(key=lambda x: (x["date"], x["league"], x["eventId"]))
    completed.sort(key=lambda x: (x["date"], x["league"], x["eventId"]))
    completed_at = dt.datetime.now(dt.timezone.utc)
    return {"schema_version": "espn-upcoming-fixtures-v1", "source": "ESPN public site API",
            "collection_started_at_utc": now.isoformat(),
            "generated_at_utc": completed_at.isoformat(), "horizon_hours": horizon_hours,
            "recent_days": recent_days, "fixture_count": len(upcoming), "fixtures": upcoming,
            "completed_match_count": len(completed), "completed_matches": completed,
            "failures": failures, "odds_fields_read": False}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--leagues", required=True)
    ap.add_argument("--now-utc", default=None, help="ISO-8601 instant; defaults to current UTC")
    ap.add_argument("--horizon-hours", type=int, default=48)
    ap.add_argument("--recent-days", type=int, default=7)
    ap.add_argument("--delay", type=float, default=.1)
    ap.add_argument("--output", default="espn-upcoming-fixtures.json")
    args = ap.parse_args()
    now = dt.datetime.fromisoformat(args.now_utc.replace("Z", "+00:00")) if args.now_utc else dt.datetime.now(dt.timezone.utc)
    if now.tzinfo is None:
        raise SystemExit("--now-utc must include timezone")
    if args.horizon_hours < 1 or args.horizon_hours > 168:
        raise SystemExit("--horizon-hours must be between 1 and 168")
    if args.recent_days < 1 or args.recent_days > 60:
        raise SystemExit("--recent-days must be between 1 and 60")
    result = collect([x.strip() for x in args.leagues.split(",") if x.strip()],
                     now.astimezone(dt.timezone.utc), args.horizon_hours, args.delay, recent_days=args.recent_days)
    with open(args.output, "w", encoding="utf-8") as out:
        json.dump(result, out, ensure_ascii=False, indent=2)
    print(json.dumps({k:v for k,v in result.items() if k != "fixtures"}, indent=2))

if __name__ == "__main__":
    main()
