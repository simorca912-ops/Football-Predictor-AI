#!/usr/bin/env python3
"""Append immutable forecasts and separate ESPN kickoff revisions to the research ledger."""
import argparse, hashlib, json, os
from datetime import datetime, timezone, timedelta
from importlib.machinery import SourceFileLoader

HERE=os.path.dirname(__file__)
MODEL=SourceFileLoader("prospective_model",os.path.join(HERE,"forecast-one-fixture-prospective.py")).load_module()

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
            for line_no,line in enumerate(f,1):
                if not line.strip(): continue
                try: rows.append(json.loads(line))
                except json.JSONDecodeError as exc:
                    raise ValueError(f"invalid JSONL at {path}:{line_no}: {exc}")
    return rows

def validate_arms(row):
    if row.get("odds_used") is not False:
        raise ValueError("odds_used must be false")
    a=row.get("arm_a") or {"status":"abstain","selected_market":None}
    b=row.get("arm_b") or {"status":"abstain","selected_market":None}
    if a.get("status")=="abstain":
        if b.get("status")!="abstain" or b.get("selected_market") is not None:
            raise ValueError("Arm B must abstain when Arm A abstains")
    elif a.get("status")=="selected":
        if b.get("status")=="selected" and b.get("selected_market") != a.get("selected_market"):
            raise ValueError("Arm B cannot switch away from Arm A market")
        if b.get("status") not in ("selected","abstain"):
            raise ValueError("invalid Arm B status")
    else:
        raise ValueError("invalid Arm A status")
    hashes=row.get("source_hashes")
    if not isinstance(hashes,dict) or not hashes.get("upcoming_fixtures_sha256") or not hashes.get("prior_candidate_ledger_sha256"):
        raise ValueError("forecast record must carry source provenance hashes")

def validate_forecast(row):
    MODEL.validate_forecast_record(row)
    validate_arms(row)

def validate_revision(row):
    required=("revision_id","event_id","original_kickoff_utc","revised_kickoff_utc",
              "observed_at_utc","original_forecast_sha256","source_snapshot_sha256")
    if row.get("schema_version")!="prospective-schedule-revision-v1" or row.get("odds_used") is not False:
        raise ValueError("invalid schedule revision schema or odds contamination")
    if any(not row.get(k) for k in required):
        raise ValueError("schedule revision is missing required provenance")
    if row.get("forecast_bytes_changed") is not False:
        raise ValueError("schedule revision must not change forecast bytes")
    return True

def preflight_immutable(path,new_rows,key_field,validator):
    existing_rows=read_jsonl(path)
    existing={}
    for row in existing_rows:
        key=str(row.get(key_field) or "")
        if not key or key in existing:
            raise ValueError(f"existing ledger has blank or duplicate {key_field}")
        existing[key]=row
    seen=set()
    for row in new_rows:
        validator(row)
        key=str(row.get(key_field) or "")
        if not key or key in seen:
            raise ValueError(f"new batch has blank or duplicate {key_field}")
        seen.add(key)
        if key in existing and canonical(existing[key])!=canonical(row):
            raise ValueError(f"immutable ledger conflict for {key_field}: {key}")
    return True

def preflight_schedule_revisions(path,new_rows):
    existing_rows=read_jsonl(path)
    existing={}
    stable=("event_id","original_kickoff_utc","revised_kickoff_utc","original_forecast_sha256")
    for row in existing_rows:
        key=str(row.get("revision_id") or "")
        if not key or key in existing:
            raise ValueError("schedule revision ledger contains blank or duplicate revision IDs")
        existing[key]=row
    seen=set()
    for row in new_rows:
        validate_revision(row)
        key=str(row["revision_id"])
        if key in seen: raise ValueError("duplicate schedule revision in incoming batch: "+key)
        seen.add(key)
        if key in existing and any(existing[key].get(k)!=row.get(k) for k in stable):
            raise ValueError("schedule revision identity conflict: "+key)
    return True

def append_immutable(path, new_rows, key_field, validator):
    existing_rows=read_jsonl(path)
    existing={}
    for row in existing_rows:
        key=str(row.get(key_field) or "")
        if not key: raise ValueError(f"existing {path} row has blank {key_field}")
        if key in existing: raise ValueError(f"existing ledger already contains duplicate {key_field}: {key}")
        existing[key]=row
    pending=[];skipped=0;batch_seen=set()
    for row in new_rows:
        validator(row)
        key=str(row.get(key_field) or "")
        if not key: raise ValueError(f"new row has blank {key_field}")
        if key in batch_seen: raise ValueError(f"duplicate {key_field} inside incoming batch: {key}")
        batch_seen.add(key)
        if key in existing:
            if canonical(existing[key]) != canonical(row):
                raise ValueError(f"immutable ledger conflict for {key_field}: {key}")
            skipped+=1
            continue
        pending.append(row);existing[key]=row
    if pending:
        os.makedirs(os.path.dirname(path) or ".",exist_ok=True)
        with open(path,"a",encoding="utf-8") as out:
            for row in pending: out.write(canonical(row)+"\n")
            out.flush();os.fsync(out.fileno())
    return {"appended":len(pending),"identical_duplicates_skipped":skipped,"total_records":len(existing)}

def append_schedule_revisions(path,new_rows):
    existing_rows=read_jsonl(path)
    existing={}
    for row in existing_rows:
        key=str(row.get("revision_id") or "")
        if not key or key in existing:
            raise ValueError("schedule revision ledger contains blank or duplicate revision IDs")
        existing[key]=row
    pending=[];skipped=0;seen=set()
    stable=("event_id","original_kickoff_utc","revised_kickoff_utc","original_forecast_sha256")
    for row in new_rows:
        validate_revision(row)
        key=str(row["revision_id"])
        if key in seen: raise ValueError("duplicate schedule revision in incoming batch: "+key)
        seen.add(key)
        if key in existing:
            if any(existing[key].get(k)!=row.get(k) for k in stable):
                raise ValueError("schedule revision identity conflict: "+key)
            skipped+=1
            continue
        pending.append(row);existing[key]=row
    if pending:
        os.makedirs(os.path.dirname(path) or ".",exist_ok=True)
        with open(path,"a",encoding="utf-8") as out:
            for row in pending: out.write(canonical(row)+"\n")
            out.flush();os.fsync(out.fileno())
    return {"appended":len(pending),"identical_transitions_skipped":skipped,"total_records":len(existing)}

def make_schedule_revision(old,new,observed_at,source_snapshot_sha256):
    old_kickoff=MODEL.parse_utc(old["kickoff_utc"])
    new_kickoff=MODEL.parse_utc(new["kickoff_utc"])
    if old_kickoff==new_kickoff: return None
    observed=MODEL.parse_utc(observed_at)
    event_id=str(old["event_id"])
    revision_id=hashlib.sha256((event_id+"|"+old_kickoff.isoformat()+"|"+new_kickoff.isoformat()).encode()).hexdigest()
    return {"schema_version":"prospective-schedule-revision-v1","revision_id":revision_id,
            "event_id":event_id,"original_kickoff_utc":old_kickoff.isoformat(),
            "revised_kickoff_utc":new_kickoff.isoformat(),"observed_at_utc":observed.isoformat(),
            "original_forecast_sha256":hashlib.sha256(canonical(old).encode()).hexdigest(),
            "source_snapshot_sha256":source_snapshot_sha256,
            "six_hour_barrier_preserved":new_kickoff-observed>=timedelta(hours=6),
            "original_arm_a_market":(old.get("arm_a") or {}).get("selected_market"),
            "original_arm_b_market":(old.get("arm_b") or {}).get("selected_market"),
            "forecast_bytes_changed":False,"odds_used":False}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--batch",required=True)
    p.add_argument("--ledger",required=True)
    p.add_argument("--revision-ledger",required=True)
    p.add_argument("--snapshot-dir",required=True)
    p.add_argument("--snapshot-at",default=None)
    a=p.parse_args()
    with open(a.batch,encoding="utf-8") as f: batch=json.load(f)
    if batch.get("schema_version")!="prospective-forecast-batch-v1" or batch.get("odds_used") is not False:
        raise ValueError("invalid or odds-contaminated forecast batch")
    rows=batch.get("forecasts",[])
    snap_at=a.snapshot_at or datetime.now(timezone.utc).isoformat()
    dt=MODEL.parse_utc(snap_at)
    name=dt.strftime("%Y%m%dT%H%M%SZ")+".json"
    snapshot_path=os.path.join(a.snapshot_dir,name)
    existing_rows=read_jsonl(a.ledger)
    existing={}
    for old in existing_rows:
        event_id=str(old.get("event_id") or "")
        if not event_id or event_id in existing:
            raise ValueError("forecast ledger contains blank or duplicate event IDs")
        existing[event_id]=old
    forecast_rows=[];revision_rows=[]
    batch_ids=set()
    for row in rows:
        event_id=str(row.get("event_id") or "")
        if event_id in batch_ids: raise ValueError("duplicate event ID in incoming forecast batch: "+event_id)
        batch_ids.add(event_id)
        status=row.get("status")
        if status not in ("selected","abstain","skipped"):
            raise ValueError("invalid forecast batch row status")
        old=existing.get(event_id)
        if old and MODEL.parse_utc(old["kickoff_utc"])!=MODEL.parse_utc(row["kickoff_utc"]):
            if status in ("selected","abstain"): validate_forecast(row)
            elif row.get("odds_used") is not False: raise ValueError("skipped row must confirm odds_used=false")
            revision=make_schedule_revision(old,row,snap_at,digest(a.batch))
            if revision: revision_rows.append(revision)
        elif status in ("selected","abstain"):
            forecast_rows.append(row)
    if (forecast_rows or revision_rows) and os.path.exists(snapshot_path):
        raise ValueError("snapshot manifest already exists: "+snapshot_path)
    # Validate both destination ledgers completely before either append starts.
    # This prevents a bad revision row from leaving a partially updated forecast ledger.
    preflight_immutable(a.ledger,forecast_rows,"event_id",validate_forecast)
    preflight_schedule_revisions(a.revision_ledger,revision_rows)
    forecast_result=append_immutable(a.ledger,forecast_rows,"event_id",validate_forecast)
    revision_result=append_schedule_revisions(a.revision_ledger,revision_rows)
    if forecast_result["appended"] or revision_result["appended"]:
        os.makedirs(a.snapshot_dir,exist_ok=True)
        manifest={"schema_version":"prospective-ledger-snapshot-v1","created_at_utc":dt.isoformat(),
                  "forecast_ledger":a.ledger,"forecast_ledger_sha256":digest(a.ledger) if os.path.exists(a.ledger) else None,
                  "revision_ledger":a.revision_ledger,"revision_ledger_sha256":digest(a.revision_ledger) if os.path.exists(a.revision_ledger) else None,
                  "forecast_record_count":forecast_result["total_records"],
                  "new_forecasts_in_snapshot":forecast_result["appended"],
                  "new_schedule_revisions_in_snapshot":revision_result["appended"],
                  "source_batch_sha256":digest(a.batch),"odds_used":False}
        with open(snapshot_path,"x",encoding="utf-8") as out:
            json.dump(manifest,out,sort_keys=True,indent=2);out.write("\n")
    print(json.dumps({"forecasts":forecast_result,"schedule_revisions":revision_result},indent=2))

if __name__=="__main__": main()
