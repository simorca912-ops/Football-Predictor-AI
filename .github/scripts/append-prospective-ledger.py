#!/usr/bin/env python3
"""Append immutable prospective forecast snapshots to the research branch ledger."""
import argparse, hashlib, json, os
from datetime import datetime, timezone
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

def append_immutable(path, new_rows, key_field, validator):
    existing_rows=read_jsonl(path)
    existing={}
    for row in existing_rows:
        key=str(row.get(key_field) or "")
        if not key: raise ValueError(f"existing {path} row has blank {key_field}")
        if key in existing:
            raise ValueError(f"existing ledger already contains duplicate {key_field}: {key}")
        existing[key]=row
    added=skipped=0
    pending=[]
    batch_seen=set()
    for row in new_rows:
        validator(row)
        key=str(row.get(key_field) or "")
        if not key: raise ValueError(f"new row has blank {key_field}")
        if key in batch_seen: raise ValueError(f"duplicate {key_field} inside incoming batch: {key}")
        batch_seen.add(key)
        if key in existing:
            if canonical(existing[key]) != canonical(row):
                raise ValueError(f"immutable forecast conflict for {key_field}: {key}")
            skipped+=1
            continue
        pending.append(row)
        existing[key]=row
    if pending:
        os.makedirs(os.path.dirname(path) or ".",exist_ok=True)
        with open(path,"a",encoding="utf-8") as out:
            for row in pending: out.write(canonical(row)+"\n")
            out.flush(); os.fsync(out.fileno())
        added=len(pending)
    return {"appended":added,"identical_duplicates_skipped":skipped,"total_records":len(existing)}

def validate_forecast(row):
    MODEL.validate_forecast_record(row)
    validate_arms(row)

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--batch",required=True)
    p.add_argument("--ledger",required=True)
    p.add_argument("--snapshot-dir",required=True)
    p.add_argument("--snapshot-at",default=None)
    a=p.parse_args()
    with open(a.batch,encoding="utf-8") as f: batch=json.load(f)
    if batch.get("schema_version")!="prospective-forecast-batch-v1" or batch.get("odds_used") is not False:
        raise ValueError("invalid or odds-contaminated forecast batch")
    rows=[r for r in batch.get("forecasts",[]) if r.get("status") in ("selected","abstain")]
    result=append_immutable(a.ledger,rows,"event_id",validate_forecast)
    if result["appended"]:
        os.makedirs(a.snapshot_dir,exist_ok=True)
        snap_at=a.snapshot_at or datetime.now(timezone.utc).isoformat()
        dt=MODEL.parse_utc(snap_at)
        name=dt.strftime("%Y%m%dT%H%M%SZ")+".json"
        snapshot_path=os.path.join(a.snapshot_dir,name)
        if os.path.exists(snapshot_path):
            raise ValueError("snapshot manifest already exists: "+snapshot_path)
        manifest={"schema_version":"prospective-ledger-snapshot-v1",
                  "created_at_utc":dt.isoformat(),"forecast_ledger":a.ledger,
                  "forecast_ledger_sha256":digest(a.ledger),
                  "forecast_record_count":result["total_records"],
                  "new_records_in_snapshot":result["appended"],
                  "source_batch_sha256":digest(a.batch),"odds_used":False}
        with open(snapshot_path,"x",encoding="utf-8") as out:
            json.dump(manifest,out,sort_keys=True,indent=2)
            out.write("\n")
    print(json.dumps(result,indent=2))

if __name__=="__main__": main()
