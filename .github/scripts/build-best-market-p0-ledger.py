#!/usr/bin/env python3
"""Full-archive prior-only candidate ledger. Research-only; odds-free."""
import argparse,csv,gzip,hashlib,json,math,os,statistics
from collections import deque
from collections import defaultdict
from datetime import datetime

def pmf(l):
 p=[math.exp(-l)]
 for k in range(1,11): p.append(p[-1]*l/k)
 return p
def markets(lh,la):
 h,a=pmf(lh),pmf(la); j=[[h[i]*a[k] for k in range(11)] for i in range(11)]
 o={"1X2_HOME":sum(j[i][k] for i in range(11) for k in range(11) if i>k),"1X2_DRAW":sum(j[i][k] for i in range(11) for k in range(11) if i==k),"1X2_AWAY":sum(j[i][k] for i in range(11) for k in range(11) if i<k)}
 o.update({"DC_1X":o["1X2_HOME"]+o["1X2_DRAW"],"DC_X2":o["1X2_AWAY"]+o["1X2_DRAW"],"DC_12":o["1X2_HOME"]+o["1X2_AWAY"]})
 b=sum(j[i][k] for i in range(1,11) for k in range(1,11));o.update({"BTTS_YES":b,"BTTS_NO":1-b})
 for n in range(5):
  u=sum(j[i][k] for i in range(11) for k in range(11) if i+k<=n);o[f"TOTAL_U{n+.5}"]=u;o[f"TOTAL_O{n+.5}"]=1-u
 for s,v in (("H",h),("A",a)):
  for n in range(4):
   u=sum(v[:n+1]);o[f"{s}_U{n+.5}"]=u;o[f"{s}_O{n+.5}"]=1-u
 return o
def label(k,h,a):
 d={"1X2_HOME":h>a,"1X2_DRAW":h==a,"1X2_AWAY":h<a,"DC_1X":h>=a,"DC_X2":a>=h,"DC_12":h!=a,"BTTS_YES":h>0 and a>0,"BTTS_NO":h==0 or a==0}
 if k in d:return int(d[k])
 f,s=k.split("_");g=h+a if f=="TOTAL" else h if f=="H" else a;u=int(g<=int(float(s[1:])-.5))
 return u if s[0]=="U" else 1-u
def wilson(k,n):
 z=1.959963984540054;p=k/n;d=1+z*z/n;c=(p+z*z/(2*n))/d;w=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
 return c-w,c+w
def sha(p):
 h=hashlib.sha256()
 with open(p,"rb") as f:
  for b in iter(lambda:f.read(1048576),b""):h.update(b)
 return h.hexdigest()
def main():
 ap=argparse.ArgumentParser();ap.add_argument("--expanded",required=True);ap.add_argument("--frozen",required=True);ap.add_argument("--out",default="p0-ledger");a=ap.parse_args()
 os.makedirs(a.out,exist_ok=True)
 expanded=json.load(open(a.expanded,encoding="utf-8"))["matches"];frozen=json.load(open(a.frozen,encoding="utf-8"))["matches"];allm=expanded+frozen
 ids=[str(x.get("eventId") or "") for x in allm]
 if any(not x for x in ids) or len(ids)!=len(set(ids)):raise SystemExit("Missing or duplicate ESPN eventId")
 for m in allm:
  for k in ("date","league","homeTeamId","awayTeamId","homeFT","awayFT"):
   if m.get(k) is None:raise SystemExit(f"Missing {k} for event {m.get('eventId')}")
  datetime.fromisoformat(m["date"].replace("Z","+00:00"))
 allm.sort(key=lambda x:(x["date"],x["league"],str(x["eventId"])))
 dates=defaultdict(list)
 for m in allm:dates[m["date"][:10]].append(m)
 teams=defaultdict(list);leagues=defaultdict(list);cal_count=defaultdict(int);cal_hits=defaultdict(int)
 league_label_windows=defaultdict(lambda:defaultdict(lambda:deque(maxlen=1000)));league_label_sums=defaultdict(lambda:defaultdict(int))
 manifest=os.path.join(a.out,"eligible-fixture-manifest.csv");ledger=os.path.join(a.out,"prior-only-candidate-ledger.jsonl.gz")
 eligible=selected=rows=0
 with open(manifest,"w",newline="",encoding="utf-8") as mf,gzip.open(ledger,"wt",encoding="utf-8",compresslevel=6) as lf:
  w=csv.DictWriter(mf,fieldnames=["event_id","kickoff_utc","utc_date","competition","home_team_id","away_team_id","home_team","away_team","home_ft","away_ft","eligible","exclusion_reason","candidate_count","selected_market","selected_label"]);w.writeheader()
  for day in sorted(dates):
   updates=[]
   for m in dates[day]:
    c=m["league"];hid=m["homeTeamId"];aid=m["awayTeamId"];th=teams[(c,hid)][-10:];ta=teams[(c,aid)][-10:];hist=leagues[c]
    if len(th)<3 or len(ta)<3 or len(hist)<20:
     w.writerow(dict(event_id=m["eventId"],kickoff_utc=m["date"],utc_date=day,competition=c,home_team_id=hid,away_team_id=aid,home_team=m.get("homeTeam"),away_team=m.get("awayTeam"),home_ft=m["homeFT"],away_ft=m["awayFT"],eligible=0,exclusion_reason="insufficient_prior_team_or_competition_history",candidate_count=0,selected_market="",selected_label=""));continue
    eligible+=1
    avh=statistics.mean(x["homeFT"] for x in hist);ava=statistics.mean(x["awayFT"] for x in hist);mid=(avh+ava)/2
    hf=statistics.mean(x["gf"] for x in th);hc=statistics.mean(x["ga"] for x in th);af=statistics.mean(x["gf"] for x in ta);ac=statistics.mean(x["ga"] for x in ta)
    lh=max(.15,min(3.5,avh*(.5*hf/mid+.5)*(.5*ac/mid+.5)));la=max(.15,min(3.5,ava*(.5*af/mid+.5)*(.5*hc/mid+.5)))
    cand=[]
    records=[]
    for key,p in sorted(markets(lh,la).items()):
     y=label(key,m["homeFT"],m["awayFT"]);q=league_label_windows[c][key];base=league_label_sums[c][key]/len(q)
     bi=min(19,max(0,int(p*20)));n=cal_count[(key,bi)];hits=cal_hits[(key,bi)];pc=lo=edge=None;status="insufficient_prior_calibration_bin"
     if n>=100:
      pc=hits/n;lo=wilson(hits,n)[0];edge=lo-base
      status="qualified" if pc>=.70 and lo>=.65 and edge>=.02 else "failed_frozen_selector_gates"
      if status=="qualified":cand.append((key,pc,lo,base,edge,y))
     rec={"event_id":m["eventId"],"kickoff_utc":m["date"],"utc_date":day,"competition":c,"home_team_id":hid,"away_team_id":aid,"market_key":key,"family":key.split("_")[0],"raw_poisson_probability":round(p,12),"reliability_bin":bi,"prior_bin_n":n,"calibrated_probability":pc,"wilson_lower95":lo,"exact_side_prior_baseline":base,"conservative_edge":edge,"observed_label":y,"qualification_status":status,"selected":0}
     records.append(rec);rows+=1;updates.append((key,bi,y))
    pick=max(cand,key=lambda x:(x[2],x[4],x[0])) if cand else None
    if pick:selected+=1
    for rec in records:
     if pick and rec["market_key"]==pick[0]:rec["selected"]=1
     lf.write(json.dumps(rec,separators=(",",":"))+"\n")
    w.writerow(dict(event_id=m["eventId"],kickoff_utc=m["date"],utc_date=day,competition=c,home_team_id=hid,away_team_id=aid,home_team=m.get("homeTeam"),away_team=m.get("awayTeam"),home_ft=m["homeFT"],away_ft=m["awayFT"],eligible=1,exclusion_reason="",candidate_count=34,selected_market=pick[0] if pick else "",selected_label=pick[5] if pick else ""))
   # Outcomes from this UTC date become available only after all forecasts for that date.
   for k,b,y in updates:cal_count[(k,b)]+=1;cal_hits[(k,b)]+=y
   for m in dates[day]:
    c=m["league"]
    for key in markets(1.0,1.0):
     q=league_label_windows[c][key]
     if len(q)==1000:league_label_sums[c][key]-=q.popleft()
     val=label(key,m["homeFT"],m["awayFT"]);q.append(val);league_label_sums[c][key]+=val
    teams[(c,m["homeTeamId"])].append({"date":m["date"],"gf":m["homeFT"],"ga":m["awayFT"]});teams[(c,m["awayTeamId"])].append({"date":m["date"],"gf":m["awayFT"],"ga":m["homeFT"]});leagues[c].append(m)
 meta={"protocol":"expanded-archive-prior-only-selector-ledger-v1","expanded_archive_sha256":sha(a.expanded),"frozen_archive_sha256":sha(a.frozen),"script_sha256":sha(__file__),"github_sha":os.getenv("GITHUB_SHA"),"total_unique_fixtures":len(allm),"eligible_fixtures":eligible,"candidate_rows":rows,"selected_fixtures":selected,"abstentions":eligible-selected,"market_catalogue_size":34,"thresholds":{"reliability_bin_width":.05,"minimum_prior_bin_observations":100,"calibrated_probability_min":.70,"wilson_lower95_min":.65,"lower95_minus_exact_side_baseline_min":.02},"temporal_rule":"UTC date-batch isolation; same-date outcomes update only after all forecasts","files":[os.path.basename(manifest),os.path.basename(ledger)],"status":"development reproduction only; not untouched confirmation"}
 json.dump(meta,open(os.path.join(a.out,"reproducibility-metadata.json"),"w"),indent=2);print(json.dumps(meta,indent=2))
if __name__=="__main__":main()
