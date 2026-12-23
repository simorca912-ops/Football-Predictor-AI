#!/usr/bin/env python3
"""Free ESPN historical-score expansion and corners-schema coverage audit.

Collects score-only fixtures from prior calendar seasons, plus a stratified
sample of up to 20 completed fixtures per league/year for summary-stat schema
inspection. Missing values remain null. Odds fields are never read or stored.
"""
import argparse, datetime as dt, json, re, time, urllib.parse, urllib.request
from collections import defaultdict

BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/{resource}"
UA = "Mozilla/5.0 (compatible; FootballResearchAudit/1.0)"

def get_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.load(r)

def scoreboard(league, year):
    # ESPN's soccer scoreboard accepts a calendar year (YYYY). Its
    # YYYYMMDD-YYYYMMDD range form is rejected with HTTP 400 on this endpoint.
    url=BASE.format(league=urllib.parse.quote(league), resource="scoreboard")+"?"+urllib.parse.urlencode({"dates":str(year),"limit":500})
    data=get_json(url)
    return data.get("events", [])

def parse_fixture(league, event):
    comp=(event.get("competitions") or [{}])[0]
    competitors=comp.get("competitors") or []
    home=next((x for x in competitors if x.get("homeAway")=="home"), {})
    away=next((x for x in competitors if x.get("homeAway")=="away"), {})
    status=(event.get("status") or {}).get("type") or {}
    if status.get("completed") is not True:
        return None
    try:
        hs=int(home.get("score")); aws=int(away.get("score"))
    except (TypeError, ValueError):
        return None
    return {
      "source":"ESPN","league":league,"eventId":str(event.get("id") or ""),
      "date":event.get("date"),"homeTeamId":str((home.get("team") or {}).get("id") or ""),
      "awayTeamId":str((away.get("team") or {}).get("id") or ""),
      "homeTeam":(home.get("team") or {}).get("displayName"),
      "awayTeam":(away.get("team") or {}).get("displayName"),
      "homeFT":hs,"awayFT":aws,"status":status.get("name")
    }

def flatten_corner_fields(node, path="$", team_context=None):
    found=[]
    if isinstance(node, dict):
        label = " ".join(str(node.get(k,"")) for k in ("name","label","displayName","abbreviation","shortDisplayName"))
        ctx = team_context
        ha = str(node.get("homeAway", node.get("home_away", ""))).lower()
        if ha in ("home", "away"): ctx=ha
        elif "home" in label.lower(): ctx="home"
        elif "away" in label.lower(): ctx="away"
        if re.search(r"corner|corners", label, re.I):
            found.append({"path":path,"label":label.strip(),"teamContext":ctx,
                          "value":node.get("displayValue",node.get("value",node.get("display"))),
                          "keys":sorted(node.keys())})
        for k,v in node.items():
            found.extend(flatten_corner_fields(v, f"{path}.{k}", ctx))
    elif isinstance(node, list):
        for i,v in enumerate(node):
            found.extend(flatten_corner_fields(v, f"{path}[{i}]", team_context))
    return found

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--leagues", required=True, help="comma-separated ESPN league slugs")
    ap.add_argument("--years", default="2021,2022,2023,2024,2025")
    ap.add_argument("--before", default="2025-11-24", help="exclusive UTC date cutoff")
    ap.add_argument("--sample-per-league-year", type=int, default=20)
    ap.add_argument("--delay", type=float, default=0.15)
    ap.add_argument("--output", default="espn-extended-seasons.json")
    ap.add_argument("--audit", default="espn-corners-coverage-audit.json")
    a=ap.parse_args()
    leagues=[x.strip() for x in a.leagues.split(",") if x.strip()]
    years=[int(x) for x in a.years.split(",")]
    cutoff=dt.date.fromisoformat(a.before)
    fixtures=[]; audit=[]; failures=[]
    seen=set()
    for league in leagues:
      for year in years:
        try:
          events=scoreboard(league,year)
        except Exception as e:
          failures.append({"league":league,"year":year,"stage":"scoreboard","error":str(e)})
          continue
        season_rows=[]
        for ev in events:
          row=parse_fixture(league,ev)
          if not row or not row["eventId"] or not row["date"]: continue
          try: day=dt.datetime.fromisoformat(row["date"].replace("Z","+00:00")).date()
          except Exception: continue
          if day>=cutoff: continue
          if row["eventId"] in seen: continue
          seen.add(row["eventId"]); season_rows.append(row)
        season_rows.sort(key=lambda x:x["date"])
        fixtures.extend(season_rows)
        # Sample the latest N in each league/year, regardless of stat availability.
        sample=season_rows[-a.sample_per_league_year:]
        per_match=[]
        for row in sample:
          try:
            url=BASE.format(league=urllib.parse.quote(league),resource="summary")+"?"+urllib.parse.urlencode({"event":row["eventId"]})
            summary=get_json(url)
            hits=flatten_corner_fields(summary)
            per_match.append({"eventId":row["eventId"],"date":row["date"],
              "homeTeam":row["homeTeam"],"awayTeam":row["awayTeam"],
              "cornerFields":hits,"hasAnyCornerField":bool(hits),
              "hasHomeAwayCornerSplit":any(x["teamContext"]=="home" for x in hits) and any(x["teamContext"]=="away" for x in hits),
              "hasExplicitFirstHalfCornerField":any(re.search(r"first.?half|1st.?half|period.?1|half.?1",x["label"]+" "+x["path"],re.I) for x in hits)})
          except Exception as e:
            per_match.append({"eventId":row["eventId"],"date":row["date"],"cornerFields":[],"summaryError":str(e),
                              "hasAnyCornerField":False,"hasHomeAwayCornerSplit":False,"hasExplicitFirstHalfCornerField":False})
          time.sleep(a.delay)
        n=len(per_match)
        audit.append({"league":league,"year":year,"completedScoreFixtures":len(season_rows),
          "sampledLatest":n,"anyCornerFields":sum(x["hasAnyCornerField"] for x in per_match),
          "homeAwayCornerSplit":sum(x["hasHomeAwayCornerSplit"] for x in per_match),
          "explicitFirstHalfCornerFields":sum(x["hasExplicitFirstHalfCornerField"] for x in per_match),
          "coveragePctAny":round(100*sum(x["hasAnyCornerField"] for x in per_match)/n,2) if n else None,
          "coveragePctHomeAway":round(100*sum(x["hasHomeAwayCornerSplit"] for x in per_match)/n,2) if n else None,
          "coveragePctFirstHalf":round(100*sum(x["hasExplicitFirstHalfCornerField"] for x in per_match)/n,2) if n else None,
          "sample":per_match})
    fixtures.sort(key=lambda x:(x["date"],x["league"],x["eventId"]))
    result={"source":"ESPN public site API; score-only archive; no odds fields",
      "years":years,"exclusiveCutoff":a.before,"leagueCount":len(leagues),
      "fixtureCount":len(fixtures),"leagues":leagues,"matches":fixtures,"failures":failures}
    report={"source":"ESPN summary endpoint; schema discovery only; missing != zero",
      "samplePerLeagueYear":a.sample_per_league_year,"leagueYearAudits":audit,
      "totals":{"leagueYears":len(audit),"sampledMatches":sum(x["sampledLatest"] for x in audit),
        "anyCornerFields":sum(x["anyCornerFields"] for x in audit),
        "homeAwayCornerSplit":sum(x["homeAwayCornerSplit"] for x in audit),
        "explicitFirstHalfCornerFields":sum(x["explicitFirstHalfCornerFields"] for x in audit)},
      "failures":failures}
    with open(a.output,"w",encoding="utf-8") as f: json.dump(result,f,ensure_ascii=False,indent=2)
    with open(a.audit,"w",encoding="utf-8") as f: json.dump(report,f,ensure_ascii=False,indent=2)
    print(json.dumps({"archive":a.output,"audit":a.audit,"fixtures":len(fixtures),"totals":report["totals"],"failures":len(failures)},indent=2))

if __name__=="__main__": main()
