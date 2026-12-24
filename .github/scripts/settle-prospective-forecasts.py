#!/usr/bin/env python3
"""Settle prospective Arm A / Arm B forecasts against ESPN completed scores."""
import argparse, hashlib, json, os
from datetime import datetime, timedelta
from collections import defaultdict

def parse_utc(value):
    d=datetime.fromisoformat(str(value).replace("Z","+00:00"))
    if d.tzinfo is None or d.utcoffset() is None:
        raise ValueError("timestamp must include timezone")
    from datetime import timezone
    return d.astimezone(timezone.utc)

def market_label(key, home, away):
    direct={"1X2_HOME":home>away,"1X2_DRAW":home==away,"1X2_AWAY":home<away,
            "DC_1X":home>=away,"DC_X2":away>=home,"DC_12":home!=away,
            "BTTS_YES":home>0 and away>0,"BTTS_NO":home==0 or away==0}
    if key in direct: return int(direct[key])
    family, side=key.split("_")
    goals=home+away if family=="TOTAL" else home if family=="H" else away
    line=float(side[1:])-.5
    under=goals<=line
    return int(under if side[0]=="U" else not under)

def sha256(path):
    h=hashlib.sha256()
    with open(path,"rb") as f:
        for b in iter(lambda:f.read(1024*1024),b""): h.update(b)
    return h.hexdigest()

def settle(forecast_path, results_path, output_path, now_utc):
    with open(results_path,encoding="utf-8") as f: payload=json.load(f)
    results={}
    for result in payload.get("completed_matches",[]):
        event_id=str(result.get("eventId") or "")
        if not event_id:
            raise ValueError("completed ESPN result is missing event ID")
        if event_id in results:
            raise ValueError("duplicate ESPN completed event ID: "+event_id)
        if result.get("completed") is not True:
            raise ValueError("ESPN result is not explicitly final: "+event_id)
        try:
            home_score, away_score = int(result["homeFT"]), int(result["awayFT"])
        except (KeyError, TypeError, ValueError):
            raise ValueError("ESPN final result has invalid full-time score: "+event_id)
        if home_score < 0 or away_score < 0:
            raise ValueError("ESPN final score cannot be negative: "+event_id)
        results[event_id]=result
    forecasts=[]
    with open(forecast_path,encoding="utf-8") as f:
        for line in f:
            if line.strip(): forecasts.append(json.loads(line))
    existing=set()
    if os.path.exists(output_path):
        with open(output_path,encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    old=json.loads(line); existing.add((str(old["event_id"]),str(old["arm"])))
    new_rows=[]
    skipped_duplicates=0
    for record in forecasts:
        event_id=str(record["event_id"])
        result=results.get(event_id)
        if not result: continue
        kickoff=parse_utc(record["kickoff_utc"])
        issued=parse_utc(record["forecasted_at_utc"])
        if issued > kickoff-timedelta(hours=6):
            raise ValueError("stored forecast violates six-hour barrier: "+event_id)
        if parse_utc(result["date"]) != kickoff:
            raise ValueError("ESPN kickoff identity mismatch: "+event_id)
        if str(result.get("league") or "") != str(record["competition"]):
            raise ValueError("ESPN competition identity mismatch: "+event_id)
        if str(result["homeTeamId"]) != str(record["home_team_id"]) or str(result["awayTeamId"]) != str(record["away_team_id"]):
            raise ValueError("ESPN team identity mismatch: "+event_id)
        if parse_utc(now_utc) < kickoff:
            continue
        home,away=int(result["homeFT"]),int(result["awayFT"])
        for arm in ("arm_a","arm_b"):
            decision=record.get(arm) or {"status":"abstain","selected_market":None}
            key=(event_id,arm.upper())
            if key in existing:
                skipped_duplicates += 1
                continue
            existing.add(key)
            market=decision.get("selected_market") if decision.get("status")=="selected" else None
            label=market_label(market,home,away) if market else None
            new_rows.append({"schema_version":"prospective-settlement-v1","event_id":event_id,
                "arm":arm.upper(),"kickoff_utc":kickoff.isoformat(),"forecasted_at_utc":issued.isoformat(),
                "competition":record["competition"],"home_team_id":record["home_team_id"],
                "away_team_id":record["away_team_id"],"market_key":market,
                "forecast_probability":decision.get("selected_probability") if market else None,
                "forecast_status":decision.get("status","abstain"),"observed_label":label,
                "home_ft":home,"away_ft":away,"result_source":"ESPN",
                "result_archive_sha256":sha256(results_path),"odds_used":False})
    os.makedirs(os.path.dirname(output_path) or ".",exist_ok=True)
    with open(output_path,"a",encoding="utf-8") as out:
        for row in new_rows: out.write(json.dumps(row,sort_keys=True,separators=(",",":"))+"\n")
        out.flush(); os.fsync(out.fileno())
    return {"new_settlements":len(new_rows),"selected_settlements":sum(r["observed_label"] is not None for r in new_rows),
            "abstention_records":sum(r["observed_label"] is None for r in new_rows),
            "duplicate_records_skipped":skipped_duplicates,"odds_used":False}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--forecasts",required=True)
    p.add_argument("--results",required=True)
    p.add_argument("--output",default="prospective-settlements.jsonl")
    p.add_argument("--now-utc",required=True)
    a=p.parse_args()
    print(json.dumps(settle(a.forecasts,a.results,a.output,a.now_utc),indent=2))

if __name__=="__main__": main()
