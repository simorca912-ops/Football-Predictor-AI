#!/usr/bin/env python3
"""Append immutable ESPN settlements for previously saved prospective forecasts."""
import argparse, hashlib, json, os
from datetime import datetime, timezone
from importlib.machinery import SourceFileLoader

HERE=os.path.dirname(__file__)
SETTLER=SourceFileLoader("settlement_model",os.path.join(HERE,"settle-prospective-forecasts.py")).load_module()

def digest(path):
    h=hashlib.sha256()
    with open(path,"rb") as f:
        for block in iter(lambda:f.read(1024*1024),b""): h.update(block)
    return h.hexdigest()

def canonical(row):
    return json.dumps(row,sort_keys=True,separators=(",",":"),ensure_ascii=False)

def read_jsonl(path):
    rows=[]
    if os.path.exists(path):
        with open(path,encoding="utf-8") as f:
            for n,line in enumerate(f,1):
                if line.strip():
                    try: rows.append(json.loads(line))
                    except json.JSONDecodeError as exc: raise ValueError(f"invalid JSONL {path}:{n}: {exc}")
    return rows

def validate_settlement(row, forecasts):
    if row.get("schema_version")!="prospective-settlement-v1" or row.get("odds_used") is not False:
        raise ValueError("invalid settlement schema or odds contamination")
    event_id=str(row.get("event_id") or "")
    arm=str(row.get("arm") or "")
    if not event_id or arm not in ("ARM_A","ARM_B"):
        raise ValueError("settlement requires event_id and ARM_A/ARM_B")
    forecast=forecasts.get(event_id)
    if not forecast:
        raise ValueError("settlement has no matching immutable forecast: "+event_id)
    if str(row.get("kickoff_utc")) != str(forecast.get("kickoff_utc")):
        if SETTLER.parse_utc(row["kickoff_utc"]) != SETTLER.parse_utc(forecast["kickoff_utc"]):
            raise ValueError("settlement kickoff does not match forecast: "+event_id)
    for field in ("competition","home_team_id","away_team_id"):
        if str(row.get(field)) != str(forecast.get(field)):
            raise ValueError("settlement identity mismatch for "+field+": "+event_id)
    decision=forecast.get("arm_a" if arm=="ARM_A" else "arm_b") or {"status":"abstain","selected_market":None}
    expected_market=decision.get("selected_market") if decision.get("status")=="selected" else None
    expected_status=decision.get("status","abstain")
    expected_probability=decision.get("selected_probability") if expected_market else None
    if row.get("market_key") != expected_market:
        raise ValueError("settlement market differs from saved arm decision: "+event_id)
    if row.get("forecast_status") != expected_status:
        raise ValueError("settlement status differs from saved arm decision: "+event_id)
    if row.get("forecast_probability") != expected_probability:
        raise ValueError("settlement probability differs from saved arm decision: "+event_id)
    if row.get("result_source") != "ESPN" or not row.get("result_archive_sha256"):
        raise ValueError("settlement must include ESPN source provenance: "+event_id)
    if expected_market is None:
        if row.get("observed_label") is not None:
            raise ValueError("abstention cannot have an observed market label")
    else:
        if row.get("observed_label") not in (0,1):
            raise ValueError("selected market settlement requires binary outcome")
        expected=SETTLER.market_label(expected_market,int(row["home_ft"]),int(row["away_ft"]))
        if int(row["observed_label"]) != expected:
            raise ValueError("settlement label does not match final score: "+event_id)
    return True

def validate_result_snapshot(payload, settled_at):
    if payload.get("schema_version")!="espn-upcoming-fixtures-v1":
        raise ValueError("unsupported ESPN results snapshot")
    if payload.get("failures"):
        raise ValueError("ESPN result collection had failures; refusing partial settlement")
    if payload.get("odds_fields_read") is not False:
        raise ValueError("ESPN results snapshot must confirm odds_fields_read=false")
    generated=payload.get("generated_at_utc")
    if not generated:
        raise ValueError("ESPN results snapshot requires generated_at_utc")
    age=SETTLER.parse_utc(settled_at)-SETTLER.parse_utc(generated)
    from datetime import timedelta
    if age < timedelta(0):
        raise ValueError("settlement timestamp precedes ESPN result collection")
    if age > timedelta(minutes=15):
        raise ValueError("ESPN result snapshot is stale; refresh before settlement")
    return True

def exclude_revised_forecasts(forecast_rows, revision_rows):
    revised={str(r.get("event_id")) for r in revision_rows}
    active=[r for r in forecast_rows if str(r.get("event_id")) not in revised]
    invalidated={str(r.get("event_id")) for r in forecast_rows if str(r.get("event_id")) in revised}
    return active,invalidated

def append_settlements(path, new_rows, forecasts):
    existing_rows=read_jsonl(path)
    existing={}
    for row in existing_rows:
        key=(str(row.get("event_id")),str(row.get("arm")))
        if key in existing: raise ValueError("duplicate existing settlement key: "+str(key))
        existing[key]=row
    pending=[]; skipped=0; batch_seen=set()
    for row in new_rows:
        validate_settlement(row,forecasts)
        key=(str(row["event_id"]),str(row["arm"]))
        if key in batch_seen: raise ValueError("duplicate settlement in incoming batch: "+str(key))
        batch_seen.add(key)
        if key in existing:
            # A refreshed ESPN archive naturally has a different file hash even when
            # this event's final score and settlement are unchanged. Preserve the
            # first settlement provenance, and treat only that snapshot-hash field
            # as non-semantic for idempotency. Any outcome/identity/model change fails.
            prior=dict(existing[key]); incoming=dict(row)
            prior.pop("result_archive_sha256",None)
            incoming.pop("result_archive_sha256",None)
            if canonical(prior) != canonical(incoming):
                raise ValueError("immutable settlement conflict: "+str(key))
            skipped+=1
            continue
        pending.append(row);existing[key]=row
    if pending:
        os.makedirs(os.path.dirname(path) or ".",exist_ok=True)
        with open(path,"a",encoding="utf-8") as out:
            for row in pending: out.write(canonical(row)+"\n")
            out.flush();os.fsync(out.fileno())
    return {"appended":len(pending),"identical_duplicates_skipped":skipped,"total_records":len(existing)}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--forecasts",required=True)
    p.add_argument("--results",required=True)
    p.add_argument("--revisions",required=True)
    p.add_argument("--ledger",required=True)
    p.add_argument("--snapshot-dir",required=True)
    p.add_argument("--snapshot-at",default=None)
    a=p.parse_args()
    forecasts={str(r["event_id"]):r for r in read_jsonl(a.forecasts)}
    if len(forecasts)!=len(read_jsonl(a.forecasts)):
        raise ValueError("forecast ledger contains duplicate event IDs")
    with open(a.results,encoding="utf-8") as f: payload=json.load(f)
    snap_at=a.snapshot_at or datetime.now(timezone.utc).isoformat()
    dt=SETTLER.parse_utc(snap_at)
    validate_result_snapshot(payload,snap_at)
    revision_rows=read_jsonl(a.revisions)
    forecast_rows=read_jsonl(a.forecasts)
    active_forecast_rows,invalidated_ids=exclude_revised_forecasts(forecast_rows,revision_rows)
    # The shared settler enforces ESPN final status via the completed_matches allowlist,
    # kickoff/team identity, and the original six-hour barrier.
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        active_forecasts=os.path.join(tmp,"active-forecasts.jsonl")
        with open(active_forecasts,"w",encoding="utf-8") as out:
            for row in active_forecast_rows:
                out.write(canonical(row)+"\n")
        generated=os.path.join(tmp,"new-settlements.jsonl")
        summary=SETTLER.settle(active_forecasts,a.results,generated,snap_at)
        summary["schedule_revision_events_skipped"]=len(invalidated_ids)
        rows=read_jsonl(generated)
    name=dt.strftime("%Y%m%dT%H%M%SZ")+".json"
    snapshot_path=os.path.join(a.snapshot_dir,name)
    if rows and os.path.exists(snapshot_path):
        raise ValueError("settlement snapshot manifest already exists: "+snapshot_path)
    result=append_settlements(a.ledger,rows,forecasts)
    if result["appended"]:
        os.makedirs(a.snapshot_dir,exist_ok=True)
        manifest={"schema_version":"prospective-settlement-snapshot-v1",
                  "created_at_utc":dt.isoformat(),"settlement_ledger":a.ledger,
                  "settlement_ledger_sha256":digest(a.ledger),
                  "forecast_ledger_sha256":digest(a.forecasts),
                  "results_source_sha256":digest(a.results),
                  "settlement_record_count":result["total_records"],
                  "new_records_in_snapshot":result["appended"],"odds_used":False}
        with open(snapshot_path,"x",encoding="utf-8") as out:
            json.dump(manifest,out,sort_keys=True,indent=2);out.write("\n")
    print(json.dumps({"settler_summary":summary,"ledger":result},indent=2))

if __name__=="__main__":main()
