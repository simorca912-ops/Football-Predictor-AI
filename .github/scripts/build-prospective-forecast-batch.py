#!/usr/bin/env python3
"""Build an offline prospective forecast batch from ESPN inputs and frozen prior ledger."""
import argparse, gzip, hashlib, json, os
from datetime import datetime, timezone, timedelta
from importlib.machinery import SourceFileLoader

HERE = os.path.dirname(__file__)
MODEL = SourceFileLoader("prospective_model", os.path.join(HERE, "forecast-one-fixture-prospective.py")).load_module()

def sha256(path):
    h=hashlib.sha256()
    with open(path,"rb") as f:
        for block in iter(lambda:f.read(1024*1024),b""):
            h.update(block)
    return h.hexdigest()

def load_scores(paths, extra_rows=()):
    rows=[]
    for path in paths:
        with open(path,encoding="utf-8") as f:
            payload=json.load(f)
        rows.extend(payload.get("matches",[]))
    rows.extend(extra_rows)
    seen={}
    for row in rows:
        event_id=str(row.get("eventId") or "")
        if not event_id:
            raise ValueError("score archive contains blank eventId")
        if event_id in seen:
            previous=seen[event_id]
            fields=("league","homeTeamId","awayTeamId","homeFT","awayFT")
            same_fields=all(str(previous.get(k)) == str(row.get(k)) for k in fields)
            same_date=MODEL.parse_utc(previous["date"]) == MODEL.parse_utc(row["date"])
            if not (same_fields and same_date):
                raise ValueError("conflicting duplicate score eventId: "+event_id)
            continue
        seen[event_id]=row
    return sorted(seen.values(),key=lambda r:(MODEL.parse_utc(r["date"]),str(r["eventId"])))

def load_calibration(path):
    opener=gzip.open if path.endswith(".gz") else open
    rows=[]
    with opener(path,"rt",encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
    return rows

def load_rescheduled_event_ids(path):
    """Return every event ID ever recorded as rescheduled; exclusion is permanent."""
    if not path or not os.path.exists(path):
        return set()
    excluded=set()
    with open(path,encoding="utf-8") as f:
        for line_no,line in enumerate(f,1):
            if not line.strip():
                continue
            row=json.loads(line)
            if row.get("schema_version") != "prospective-schedule-revision-v1":
                raise ValueError(f"unsupported schedule revision at line {line_no}")
            event_id=str(row.get("event_id") or "")
            if not event_id:
                raise ValueError(f"blank event_id in schedule revision at line {line_no}")
            excluded.add(event_id)
    return excluded


def build_batch(fixtures_path, score_paths, ledger_path, issued_at, schedule_revision_ledger=None):
    issued=datetime.fromisoformat(issued_at.replace("Z","+00:00"))
    if issued.tzinfo is None:
        raise ValueError("issued_at must include timezone")
    issued=issued.astimezone(timezone.utc)
    with open(fixtures_path,encoding="utf-8") as f:
        upcoming=json.load(f)
    if upcoming.get("schema_version") != "espn-upcoming-fixtures-v1":
        raise ValueError("unsupported upcoming fixture schema")
    snapshot_at=upcoming.get("generated_at_utc")
    if not snapshot_at:
        raise ValueError("upcoming fixture snapshot must include generated_at_utc")
    snapshot_dt=MODEL.parse_utc(snapshot_at)
    if issued < snapshot_dt:
        raise ValueError("forecast timestamp cannot precede completion of ESPN source collection")
    if issued-snapshot_dt > timedelta(minutes=15):
        raise ValueError("ESPN source snapshot is stale; refresh before forecasting")
    if upcoming.get("failures"):
        raise ValueError("ESPN collection had request failures; refusing partial-source forecast")
    if upcoming.get("odds_fields_read") is not False:
        raise ValueError("ESPN source snapshot must confirm odds_fields_read=false")
    scores=load_scores(score_paths, upcoming.get("completed_matches", []))
    calibration=load_calibration(ledger_path)
    rows=[]
    permanently_excluded=load_rescheduled_event_ids(schedule_revision_ledger)
    for fixture in upcoming.get("fixtures",[]):
        event_id=str(fixture.get("eventId") or "")
        kickoff=MODEL.parse_utc(fixture["date"])
        if event_id in permanently_excluded:
            rows.append({"event_id":event_id,"kickoff_utc":kickoff.isoformat(),
                         "forecasted_at_utc":issued.isoformat(),"status":"skipped",
                         "reason":"previously_rescheduled_event_permanently_excluded",
                         "odds_used":False})
            continue
        if kickoff <= issued:
            continue
        if kickoff < issued + __import__("datetime").timedelta(hours=6):
            rows.append({"event_id":str(fixture["eventId"]),"kickoff_utc":kickoff.isoformat(),
                         "forecasted_at_utc":issued.isoformat(),"status":"skipped",
                         "reason":"inside_six_hour_pre_kickoff_barrier","odds_used":False})
            continue
        row=MODEL.forecast_one(fixture,scores,calibration,issued.isoformat())
        protocol_path=os.path.join(HERE,"..","..","research","BEST_MARKET_SHRINKAGE_PROSPECTIVE_CONFIRMATION_V2_2026-12-24.md")
        row["source_hashes"]={"upcoming_fixtures_sha256":sha256(fixtures_path),
                              "score_archive_sha256":[sha256(p) for p in score_paths],
                              "prior_candidate_ledger_sha256":sha256(ledger_path),
                              "forecaster_code_sha256":sha256(os.path.join(HERE,"forecast-one-fixture-prospective.py")),
                              "batch_builder_sha256":sha256(__file__),
                              "protocol_sha256":sha256(protocol_path),
                              "research_commit_sha":os.getenv("GITHUB_SHA")}
        rows.append(row)
    ids=[str(r["event_id"]) for r in rows]
    if len(ids)!=len(set(ids)):
        raise ValueError("duplicate ESPN event IDs in forecast batch")
    return {"schema_version":"prospective-forecast-batch-v1",
            "forecasted_at_utc":issued.isoformat(),"source":"ESPN public site API",
            "odds_used":False,"forecast_count":sum(r["status"] in ("selected","abstain") for r in rows),
            "skipped_count":sum(r["status"]=="skipped" for r in rows),"forecasts":rows}

def append_forecast_jsonl(path, rows):
    """Append the first pre-kickoff forecast per event; never overwrite it."""
    os.makedirs(os.path.dirname(path) or ".",exist_ok=True)
    existing=set()
    if os.path.exists(path):
        with open(path,encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    existing.add(str(json.loads(line)["event_id"]))
    added=skipped=0
    with open(path,"a",encoding="utf-8") as out:
        for row in rows:
            if row.get("status")=="skipped":
                continue
            MODEL.validate_forecast_record(row)
            event_id=str(row["event_id"])
            if event_id in existing:
                skipped+=1
                continue
            out.write(json.dumps(row,sort_keys=True,separators=(",",":"))+"\n")
            existing.add(event_id)
            added+=1
        out.flush(); os.fsync(out.fileno())
    return {"appended":added,"existing_event_ids_skipped":skipped}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--fixtures",required=True)
    p.add_argument("--score-archives",required=True,help="comma-separated ESPN JSON archive paths")
    p.add_argument("--prior-ledger",required=True,help="gzip P0 prior-only candidate ledger")
    p.add_argument("--issued-at",required=True,help="explicit timezone-aware ISO timestamp")
    p.add_argument("--schedule-revision-ledger",default=None,help="append-only schedule revision ledger; every event listed is permanently excluded")
    p.add_argument("--output",default="prospective-forecast-batch.json")
    p.add_argument("--append-jsonl",default=None,help="optional append-only forecast ledger path")
    a=p.parse_args()
    score_paths=[x for x in a.score_archives.split(",") if x]
    result=build_batch(a.fixtures,score_paths,a.prior_ledger,a.issued_at,a.schedule_revision_ledger)
    if a.append_jsonl:
        result["append_ledger"]=append_forecast_jsonl(a.append_jsonl,result["forecasts"])
    with open(a.output,"w",encoding="utf-8") as f:
        json.dump(result,f,ensure_ascii=False,indent=2)
    print(json.dumps({k:v for k,v in result.items() if k!="forecasts"},indent=2))

if __name__=="__main__": main()
