#!/usr/bin/env python3
"""Normalize SportsDataHQ NBA odds: regular-season snapshots only, strict T-60."""
from __future__ import annotations
import argparse, json, sys
from pathlib import Path
import pandas as pd

def col(df, names, label):
    for n in names:
        if n in df.columns: return n
    raise ValueError(f"Missing {label}; expected one of {names}")

def decimal_price(v):
    x = pd.to_numeric(v, errors="coerce")
    if pd.isna(x): return None
    x = float(x)
    if x < 0: return round(1 + 100 / abs(x), 8)
    if x >= 100: return round(1 + x / 100, 8)
    if x > 1: return x
    return None

def season_label(v):
    if pd.isna(v): return None
    s = str(v).strip()
    if s in ("2024-25", "2025-26"): return s
    try: y = int(float(s))
    except ValueError: return None
    return {2025:"2024-25", 2026:"2025-26"}.get(y)

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--games", required=True); p.add_argument("--odds", required=True)
    p.add_argument("--output", required=True); p.add_argument("--line-output"); p.add_argument("--audit", required=True)
    a=p.parse_args()
    line_output=Path(a.line_output) if a.line_output else Path(a.output).with_name(Path(a.output).stem + "_lines.csv")
    g=pd.read_csv(a.games, dtype={"game_id":"string"})
    o=pd.read_csv(a.odds, dtype={"game_id":"string"})
    gid_g=col(g,("game_id",),"games.game_id"); gid_o=col(o,("game_id",),"odds.game_id")
    season=col(g,("season",),"games.season")
    stype=col(g,("season_type",),"games.season_type")
    start=col(g,("starts_at","scheduled_start_utc","start_time_utc"),"scheduled start")
    snap=col(o,("snapshot_type",),"snapshot_type")
    captured=col(o,("captured_at",),"captured_at")
    book=col(o,("bookmaker",),"bookmaker")
    line=col(o,("total","total_line"),"total line")
    over=col(o,("total_over_odds",),"total_over_odds")
    under=col(o,("total_under_odds",),"total_under_odds")
    g=g.copy(); o=o.copy()
    g["game_id"]=g[gid_g].astype("string").str.strip()
    o["game_id"]=o[gid_o].astype("string").str.strip()
    g["season_label"]=g[season].map(season_label)
    g["season_type_num"]=pd.to_numeric(g[stype],errors="coerce")
    g["scheduled_start_utc"]=pd.to_datetime(g[start],utc=True,errors="coerce")
    regular=g[g["season_type_num"].eq(2)&g["season_label"].isin(["2024-25","2025-26"])&
              g["scheduled_start_utc"].notna()&g["game_id"].notna()&g["game_id"].ne("")].copy()
    dup=int(regular["game_id"].duplicated(keep=False).sum())
    if dup: raise ValueError(f"Ambiguous regular-season game_id rows: {dup}")
    o["snapshot_type_norm"]=o[snap].astype("string").str.lower().str.strip()
    snapshots=o[o["snapshot_type_norm"].eq("snapshot")].copy()
    snapshots["snapshot_time_utc"]=pd.to_datetime(snapshots[captured],utc=True,errors="coerce")
    snapshots["line_num"]=pd.to_numeric(snapshots[line],errors="coerce")
    snapshots["over_decimal"]=snapshots[over].map(decimal_price)
    snapshots["under_decimal"]=snapshots[under].map(decimal_price)
    j=snapshots.merge(regular[["game_id","season_label","scheduled_start_utc"]],on="game_id",how="inner",validate="many_to_one")
    j["minutes_before_tip"]=(j["scheduled_start_utc"]-j["snapshot_time_utc"]).dt.total_seconds()/60
    audit={
      "games_input":len(pd.read_csv(a.games)), "odds_rows_input":len(o),
      "target_regular_season_games":len(regular),
      "playoff_or_other_games_excluded":int((pd.to_numeric(g[stype],errors="coerce")!=2).sum()),
      "opening_and_closing_rows_excluded":int((~o["snapshot_type_norm"].eq("snapshot")).sum()),
      "snapshot_rows":len(snapshots),"snapshot_rows_joined_to_target_regular_season":len(j),
      "snapshot_rows_missing_captured_at":int(j["snapshot_time_utc"].isna().sum()),
      "snapshot_rows_missing_total_line":int(j["line_num"].isna().sum()),
      "snapshot_rows_missing_over_price":int(j["over_decimal"].isna().sum()),
      "snapshot_rows_missing_under_price":int(j["under_decimal"].isna().sum()),
      "snapshot_rows_after_t_minus_60":int((j["minutes_before_tip"]<60).fillna(False).sum())
    }
    # T-60 line availability is independent from price availability.
    line_eligible=j[j["snapshot_time_utc"].notna()&j["line_num"].notna()&
      (j["minutes_before_tip"]>=60)&(j["snapshot_time_utc"]<j["scheduled_start_utc"])].copy()
    eligible=line_eligible[line_eligible["over_decimal"].notna()&line_eligible["under_decimal"].notna()&
      (line_eligible["over_decimal"]>1)&(line_eligible["under_decimal"]>1)].copy()
    line_rows=[]
    for r in line_eligible.itertuples(index=False):
      line_rows.append({"season":r.season_label,"game_id":r.game_id,"snapshot_time_utc":r.snapshot_time_utc.isoformat(),
        "scheduled_start_utc":r.scheduled_start_utc.isoformat(),"bookmaker":getattr(r,book),
        "market":"total","line":float(r.line_num),"phase":"prematch","has_paired_ou_prices":bool(pd.notna(r.over_decimal) and pd.notna(r.under_decimal) and r.over_decimal>1 and r.under_decimal>1)})
    line_out=pd.DataFrame(line_rows,columns=["season","game_id","snapshot_time_utc","scheduled_start_utc","bookmaker","market","line","phase","has_paired_ou_prices"])
    line_output.parent.mkdir(parents=True,exist_ok=True); line_out.to_csv(line_output,index=False)
    rows=[]
    for r in eligible.itertuples(index=False):
      common={"season":r.season_label,"game_id":r.game_id,"snapshot_time_utc":r.snapshot_time_utc.isoformat(),
        "scheduled_start_utc":r.scheduled_start_utc.isoformat(),"bookmaker":getattr(r,book),
        "market":"total","line":float(r.line_num),"phase":"prematch"}
      rows += [{**common,"selection":"over","decimal_odds":float(r.over_decimal)},
               {**common,"selection":"under","decimal_odds":float(r.under_decimal)}]
    out=pd.DataFrame(rows,columns=["season","game_id","snapshot_time_utc","scheduled_start_utc","bookmaker","market","selection","line","decimal_odds","phase"])
    Path(a.output).parent.mkdir(parents=True,exist_ok=True); out.to_csv(a.output,index=False)
    audit.update({"t60_line_snapshot_rows":len(line_eligible),
      "t60_line_games":int(line_eligible["game_id"].nunique()) if len(line_eligible) else 0,
      "t60_line_games_by_season":{s:int(line_eligible.loc[line_eligible["season_label"].eq(s),"game_id"].nunique()) for s in ("2024-25","2025-26")},
      "t60_line_rows_with_paired_ou_prices":int((line_eligible["over_decimal"].notna() & line_eligible["under_decimal"].notna() & (line_eligible["over_decimal"]>1) & (line_eligible["under_decimal"]>1)).sum()),
      "t60_line_rows_missing_over_price":int(line_eligible["over_decimal"].isna().sum()),
      "t60_line_rows_missing_under_price":int(line_eligible["under_decimal"].isna().sum()),
      "eligible_snapshot_rows_with_paired_prices_at_t_minus_60":len(eligible),
      "normalized_over_under_rows":len(out),"normalized_t60_line_rows":len(line_out),
      "eligible_price_games":int(eligible["game_id"].nunique()) if len(eligible) else 0,
      "eligible_price_games_by_season":{s:int(eligible.loc[eligible["season_label"].eq(s),"game_id"].nunique()) for s in ("2024-25","2025-26")},
      "status":"PASS_LINE_AND_PRICE_NORMALIZATION" if len(out) else ("LINE_ONLY_NO_T60_OU_PRICES" if len(line_out) else "NO_ELIGIBLE_T60_LINES"),
      "line_rule":"season_type=2 AND snapshot_type=snapshot AND captured_at present AND total line present AND captured_at <= scheduled_start_utc - 60 minutes",
      "price_rule":"T-60 line rule AND both valid total_over_odds and total_under_odds present",
      "limitations":["No timestamps are synthesized from minutes_before_start.","Opening and closing rows are excluded unconditionally.","Line-only rows are not eligible for ROI or M5 pricing.","This is schema normalization only, not a model benchmark."]})
    Path(a.audit).parent.mkdir(parents=True,exist_ok=True); Path(a.audit).write_text(json.dumps(audit,indent=2))
    print(json.dumps(audit,indent=2)); return 0 if len(line_out) else 2
if __name__=="__main__": sys.exit(main())
