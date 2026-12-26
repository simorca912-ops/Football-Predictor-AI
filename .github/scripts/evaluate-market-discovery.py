import json, math, os, warnings
from collections import defaultdict
from datetime import datetime, timedelta
import numpy as np
from scipy.stats import poisson, nbinom, binomtest
from sklearn.impute import SimpleImputer
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import HistGradientBoostingClassifier

warnings.filterwarnings("ignore", category=RuntimeWarning)
INPUT = "artifacts/market-discovery-historical-matches.json"
OUT_JSON = "artifacts/market-discovery-walk-forward-results.json"
OUT_MD = "artifacts/market-discovery-walk-forward-results.md"
MIN_PRIOR = 3
GRID = np.arange(0, 16)

MARKETS = [
    ("ft_over_1_5","FT total Over 1.5","ft"),
    ("ft_over_3_5","FT total Over 3.5","ft"),
    ("home_team_over_0_5","Home team Over 0.5 goals","ft"),
    ("home_team_over_1_5","Home team Over 1.5 goals","ft"),
    ("away_team_over_0_5","Away team Over 0.5 goals","ft"),
    ("away_team_over_1_5","Away team Over 1.5 goals","ft"),
    ("home_clean_sheet","Home team clean sheet","ft"),
    ("away_clean_sheet","Away team clean sheet","ft"),
    ("home_win_to_nil","Home win to nil","ft"),
    ("away_win_to_nil","Away win to nil","ft"),
    ("ft_home_win","Full-time home win","ft"),
    ("ft_draw","Full-time draw","ft"),
    ("ft_away_win","Full-time away win","ft"),
    ("ht_over_0_5","ESPN period-1 total Over 0.5","ht"),
    ("ht_over_1_5","ESPN period-1 total Over 1.5","ht"),
    ("ht_over_2_5","ESPN period-1 total Over 2.5","ht"),
    ("ht_home_score","Home team scores in ESPN period 1","ht"),
    ("ht_away_score","Away team scores in ESPN period 1","ht"),
    ("ht_home_win","ESPN period-1 home win","ht"),
    ("ht_draw","ESPN period-1 draw","ht"),
    ("ht_away_win","ESPN period-1 away win","ht"),
    ("sh_over_0_5","ESPN period-2 total Over 0.5","sh"),
    ("sh_over_1_5","ESPN period-2 total Over 1.5","sh"),
    ("sh_home_score","Home team scores in ESPN period 2","sh"),
    ("sh_away_score","Away team scores in ESPN period 2","sh"),
    ("home_both_halves","Home team scores in both ESPN periods","both"),
    ("away_both_halves","Away team scores in both ESPN periods","both"),
]

def mean(values):
    values=[float(x) for x in values if x is not None and np.isfinite(float(x))]
    return float(np.mean(values)) if values else np.nan

def avg_last(records, field, n):
    return mean([x.get(field) for x in records[-n:]])

def make_team_block(prefix, history, venue):
    out={}
    out[prefix+"_n"]=len(history)
    out[prefix+"_rest_days"]=np.nan
    if history:
        try:
            out[prefix+"_rest_days"]=(datetime.fromisoformat(history[-1]["date"].replace("Z","+00:00"))-
                datetime.fromisoformat(history[-1]["date"].replace("Z","+00:00"))).total_seconds()/86400
            # Replaced below using current fixture date.
        except Exception: pass
    for field in ("gf","ga","htf","hta","shf","sha"):
        for n in (5,10):
            out[f"{prefix}_{field}{n}"]=avg_last(history,field,n)
    venue_history=[x for x in history if x.get("venue")==venue]
    out[prefix+"_venue_n"]=len(venue_history)
    for field in ("gf","ga","htf","hta","shf","sha"):
        for n in (5,10):
            out[f"{prefix}_{field}_{venue}{n}"]=avg_last(venue_history,field,n)
    return out

def add_rest(block, prefix, history, current_date):
    if not history: return
    try:
        prev=datetime.fromisoformat(history[-1]["date"].replace("Z","+00:00"))
        cur=datetime.fromisoformat(current_date.replace("Z","+00:00"))
        block[prefix+"_rest_days"]=max(0.0,(cur-prev).total_seconds()/86400)
    except Exception: pass

def labels_for(m):
    h,a=m["homeFT"],m["awayFT"]
    if h is None or a is None: return {}
    ht_h=ht_a=sh_h=sh_a=None
    if m.get("validTwoPeriods"):
        ht_h=m["homePeriods"][0]["value"]; ht_a=m["awayPeriods"][0]["value"]
        sh_h=h-ht_h; sh_a=a-ht_a
    lab={
      "ft_over_1_5":int(h+a>=2),"ft_over_3_5":int(h+a>=4),
      "home_team_over_0_5":int(h>=1),"home_team_over_1_5":int(h>=2),
      "away_team_over_0_5":int(a>=1),"away_team_over_1_5":int(a>=2),
      "home_clean_sheet":int(a==0),"away_clean_sheet":int(h==0),
      "home_win_to_nil":int(h>a and a==0),"away_win_to_nil":int(a>h and h==0),
      "ft_home_win":int(h>a),"ft_draw":int(h==a),"ft_away_win":int(a>h)
    }
    if ht_h is not None:
      lab.update({
       "ht_over_0_5":int(ht_h+ht_a>=1),"ht_over_1_5":int(ht_h+ht_a>=2),
       "ht_over_2_5":int(ht_h+ht_a>=3),"ht_home_score":int(ht_h>=1),
       "ht_away_score":int(ht_a>=1),"ht_home_win":int(ht_h>ht_a),
       "ht_draw":int(ht_h==ht_a),"ht_away_win":int(ht_a>ht_h),
       "sh_over_0_5":int(sh_h+sh_a>=1),"sh_over_1_5":int(sh_h+sh_a>=2),
       "sh_home_score":int(sh_h>=1),"sh_away_score":int(sh_a>=1),
       "home_both_halves":int(ht_h>=1 and sh_h>=1),
       "away_both_halves":int(ht_a>=1 and sh_a>=1)
      })
    return lab

def parse_dt(value):
    return datetime.fromisoformat(value.replace("Z","+00:00"))

def make_features(matches):
    team_hist=defaultdict(list); league_hist=defaultdict(list)
    rows=[]
    # Same-UTC-date matches are scored from state before that date is added.
    bydate=defaultdict(list)
    for m in matches:
        bydate[(m["league"],m["date"][:10])].append(m)
    for league,datekey in sorted(bydate, key=lambda x:x[1]):
        group=bydate[(league,datekey)]
        for m in group:
            hkey=(league,m["homeTeamId"]); akey=(league,m["awayTeamId"])
            kickoff=parse_dt(m["date"])
            cutoff=kickoff-timedelta(hours=6)
            hh=[x for x in team_hist[hkey] if parse_dt(x["date"])<=cutoff]
            ah=[x for x in team_hist[akey] if parse_dt(x["date"])<=cutoff]
            feat={}
            feat.update(make_team_block("home",hh,"home"))
            feat.update(make_team_block("away",ah,"away"))
            add_rest(feat,"home",hh,m["date"]); add_rest(feat,"away",ah,m["date"])
            lh=[x for x in league_hist[league] if parse_dt(x["date"])<=cutoff][-100:]
            feat["league_prior_n"]=len(league_hist[league])
            for field,name in (("homeFT","league_home_ft_mean"),("awayFT","league_away_ft_mean"),
                               ("homeHT","league_home_ht_mean"),("awayHT","league_away_ht_mean"),
                               ("homeSH","league_home_sh_mean"),("awaySH","league_away_sh_mean")):
                feat[name]=mean([x.get(field) for x in lh])
            feat["neutral_site"]=float(bool(m.get("neutralSite")))
            row={"league":league,"eventId":m["eventId"],"date":m["date"],"match":m["match"],
                 "features":feat,"labels":labels_for(m),
                 "homeFT":m["homeFT"],"awayFT":m["awayFT"],
                 "homeHT":m["homePeriods"][0]["value"] if m.get("validTwoPeriods") else None,
                 "awayHT":m["awayPeriods"][0]["value"] if m.get("validTwoPeriods") else None,
                 "homeSH":m["homeFT"]-m["homePeriods"][0]["value"] if m.get("validTwoPeriods") else None,
                 "awaySH":m["awayFT"]-m["awayPeriods"][0]["value"] if m.get("validTwoPeriods") else None}
            rows.append(row)
        # Update only after every fixture on the date has had features created.
        for m in group:
            if m["homeFT"] is None or m["awayFT"] is None: continue
            valid=m.get("validTwoPeriods",False)
            htf=m["homePeriods"][0]["value"] if valid else None
            hta=m["awayPeriods"][0]["value"] if valid else None
            hrec={"date":m["date"],"gf":m["homeFT"],"ga":m["awayFT"],"htf":htf,"hta":hta,
                  "shf":m["homeFT"]-htf if valid else None,"sha":m["awayFT"]-hta if valid else None,"venue":"home"}
            arec={"date":m["date"],"gf":m["awayFT"],"ga":m["homeFT"],"htf":hta,"hta":htf,
                  "shf":m["awayFT"]-hta if valid else None,"sha":m["homeFT"]-htf if valid else None,"venue":"away"}
            team_hist[(league,m["homeTeamId"])].append(hrec)
            team_hist[(league,m["awayTeamId"])].append(arec)
            league_hist[league].append({"date":m["date"],"homeFT":m["homeFT"],"awayFT":m["awayFT"],
                "homeHT":htf,"awayHT":hta,
                "homeSH":m["homeFT"]-htf if valid else None,
                "awaySH":m["awayFT"]-hta if valid else None})
    # Chronological 70/30 split separately in each competition.
    byleague=defaultdict(list)
    for r in rows: byleague[r["league"]].append(r)
    for league,items in byleague.items():
        items.sort(key=lambda x:(x["date"],x["eventId"]))
        unique_days=sorted({r["date"][:10] for r in items})
        train_cut=max(1,min(len(unique_days)-2,int(len(unique_days)*0.60)))
        dev_cut=max(train_cut+1,min(len(unique_days)-1,int(len(unique_days)*0.70)))
        train_day=unique_days[train_cut]
        confirm_day=unique_days[dev_cut]
        for r in items:
            day=r["date"][:10]
            if day<train_day: r["split"]="train"
            elif day<confirm_day: r["split"]="development"
            else: r["split"]="confirmation"
    return rows

def fit_alpha(counts):
    x=np.asarray([v for v in counts if v is not None],dtype=float)
    if len(x)<30: return 0.0
    mu=float(np.mean(x)); var=float(np.var(x))
    if mu<=0 or var<=mu: return 0.0
    return float(max(0.001,min(2.0,(var-mu)/(mu*mu))))

def pmf(mu,alpha,kind):
    mu=max(0.001,float(mu))
    if kind=="poisson" or alpha<=0:
        p=poisson.pmf(GRID,mu)
    else:
        r=1.0/alpha; prob=r/(r+mu)
        p=nbinom.pmf(GRID,r,prob)
    s=float(np.sum(p))
    return p/s if s>0 else np.eye(1,16,0)[0]

def event_prob(market, row, kind, alphas):
    f=row["features"]
    def val(k):
        v=f.get(k,np.nan)
        return float(v) if v is not None and np.isfinite(v) else np.nan
    def avg(*vals):
        xs=[x for x in vals if np.isfinite(x) and x>=0]
        return float(np.mean(xs)) if xs else 0.8
    lh=avg(val("home_gf10"),val("away_ga10"),val("league_home_ft_mean"))
    la=avg(val("away_gf10"),val("home_ga10"),val("league_away_ft_mean"))
    hh=avg(val("home_htf10"),val("away_hta10"),val("league_home_ht_mean"))
    ha=avg(val("away_htf10"),val("home_hta10"),val("league_away_ht_mean"))
    # Second-half means are full-time minus first-period rates, never fitted to current outcomes.
    sh=max(0.05,lh-hh); sa=max(0.05,la-ha)
    if market.startswith("ht_"): mus=(hh,ha); alpha_names=("homeHT","awayHT")
    elif market.startswith("sh_"): mus=(sh,sa); alpha_names=("homeSH","awaySH")
    else: mus=(lh,la); alpha_names=("homeFT","awayFT")
    ph=pmf(mus[0],alphas.get(alpha_names[0],0),kind)
    pa=pmf(mus[1],alphas.get(alpha_names[1],0),kind)
    mat=np.outer(ph,pa)
    h,a=np.meshgrid(GRID,GRID,indexing="ij")
    pred={
      "ft_over_1_5":h+a>=2,"ft_over_3_5":h+a>=4,
      "home_team_over_0_5":h>=1,"home_team_over_1_5":h>=2,
      "away_team_over_0_5":a>=1,"away_team_over_1_5":a>=2,
      "home_clean_sheet":a==0,"away_clean_sheet":h==0,
      "home_win_to_nil":(h>a)&(a==0),"away_win_to_nil":(a>h)&(h==0),
      "ft_home_win":h>a,"ft_draw":h==a,"ft_away_win":a>h,
      "ht_over_0_5":h+a>=1,"ht_over_1_5":h+a>=2,"ht_over_2_5":h+a>=3,
      "ht_home_score":h>=1,"ht_away_score":a>=1,"ht_home_win":h>a,
      "ht_draw":h==a,"ht_away_win":a>h,
      "sh_over_0_5":h+a>=1,"sh_over_1_5":h+a>=2,
      "sh_home_score":h>=1,"sh_away_score":a>=1,
      "home_both_halves":None,"away_both_halves":None
    }
    if market=="home_both_halves":
        ht_h=avg(val("home_htf10"),val("away_hta10"),val("league_home_ht_mean"))
        ht_a=avg(val("away_htf10"),val("home_hta10"),val("league_away_ht_mean"))
        ph1=pmf(ht_h,alphas.get("homeHT",0),kind); pa1=pmf(ht_a,alphas.get("awayHT",0),kind)
        ph2=pmf(max(.05,lh-ht_h),alphas.get("homeSH",0),kind); pa2=pmf(max(.05,la-ht_a),alphas.get("awaySH",0),kind)
        return float(np.sum(ph1[1:])*np.sum(ph2[1:]))
    if market=="away_both_halves":
        ht_h=avg(val("home_htf10"),val("away_hta10"),val("league_home_ht_mean"))
        ht_a=avg(val("away_htf10"),val("home_hta10"),val("league_away_ht_mean"))
        ph1=pmf(ht_h,alphas.get("homeHT",0),kind); pa1=pmf(ht_a,alphas.get("awayHT",0),kind)
        ph2=pmf(max(.05,lh-ht_h),alphas.get("homeSH",0),kind); pa2=pmf(max(.05,la-ht_a),alphas.get("awaySH",0),kind)
        return float(np.sum(pa1[1:])*np.sum(pa2[1:]))
    mask=pred.get(market)
    return float(np.sum(mat[mask])) if mask is not None else np.nan

def ece(y,p,bins=10):
    y=np.asarray(y); p=np.asarray(p)
    edges=np.linspace(0,1,bins+1); total=len(y); out=0.0
    for i in range(bins):
        mask=(p>=edges[i]) & (p<(edges[i+1] if i<bins-1 else edges[i+1]+1e-12))
        if mask.any(): out+=mask.sum()/total*abs(float(y[mask].mean())-float(p[mask].mean()))
    return float(out)

def wilson(k,n,z=1.96):
    if n==0:return [None,None]
    ph=k/n; den=1+z*z/n
    center=(ph+z*z/(2*n))/den
    half=z*math.sqrt(ph*(1-ph)/n+z*z/(4*n*n))/den
    return [round(center-half,4),round(center+half,4)]

def holm(pvals):
    valid=[(i,p) for i,p in enumerate(pvals) if p is not None]
    ordered=sorted(valid,key=lambda x:x[1]); out=[None]*len(pvals); running=0.0; m=len(ordered)
    for rank,(idx,p) in enumerate(ordered):
        adjusted=min(1.0,(m-rank)*p)
        running=max(running,adjusted); out[idx]=running
    return out

def metrics(y,p,train_prev):
    y=np.asarray(y,dtype=int); p=np.clip(np.asarray(p,dtype=float),1e-6,1-1e-6)
    pred=(p>=0.5).astype(int); correct=(pred==y)
    base=int(train_prev>=0.5); base_correct=(np.full(len(y),base)==y)
    acc=float(correct.mean()); brier=float(np.mean((p-y)**2))
    ll=float(np.mean(-(y*np.log(p)+(1-y)*np.log(1-p))))
    basep=float(np.clip(train_prev,1e-6,1-1e-6))
    base_brier=float(np.mean((basep-y)**2))
    base_ll=float(np.mean(-(y*np.log(basep)+(1-y)*np.log(1-basep))))
    conf=np.maximum(p,1-p)
    confident={}
    for threshold in (.7,.8):
        mask=conf>=threshold
        confident[str(threshold)]={"n":int(mask.sum()),"coverage":round(float(mask.mean()),4),
          "accuracy":round(float(correct[mask].mean()),4) if mask.any() else None,
          "ci95":wilson(int(correct[mask].sum()),int(mask.sum()))}
    n01=int(np.sum(correct & ~base_correct)); n10=int(np.sum(~correct & base_correct))
    pvalue=float(binomtest(n01,n01+n10,0.5,alternative='greater').pvalue) if n01+n10 else 1.0
    return {"n":len(y),"accuracy":round(acc,4),"accuracy_ci95":wilson(int(correct.sum()),len(y)),
      "majority_baseline_accuracy":round(float(base_correct.mean()),4),
      "brier":round(brier,5),"logloss":round(ll,5),"ece10":round(ece(y,p),5),
      "brier_skill_vs_train_rate":round(1-brier/base_brier,5) if base_brier>0 else None,
      "logloss_skill_vs_train_rate":round(1-ll/base_ll,5) if base_ll>0 else None,
      "confidence_coverage":confident,"mcnemar_p_vs_majority":pvalue,
      "model_correct_baseline_wrong":n01,"model_wrong_baseline_correct":n10}

def main():
    with open(INPUT) as f: raw=json.load(f)
    with open("artifacts/production-poisson-market-predictions.json") as f: production=json.load(f)
    production_by_event={x["eventId"]:x["markets"] for x in production["predictions"]}
    matches=raw["matches"]
    rows=make_features(matches)
    feature_names=sorted({k for r in rows for k in r["features"]})
    for r in rows:
        r["x"]=[r["features"].get(k,np.nan) for k in feature_names]
    train=[r for r in rows if r["split"]=="train"]
    development=[r for r in rows if r["split"]=="development"]
    confirmation=[r for r in rows if r["split"]=="confirmation"]
    # Market-specific dispersion is estimated only from the earliest training cohort.
    alphas={
      "homeFT":fit_alpha([r["homeFT"] for r in train]),
      "awayFT":fit_alpha([r["awayFT"] for r in train]),
      "homeHT":fit_alpha([r["homeHT"] for r in train if r["homeHT"] is not None]),
      "awayHT":fit_alpha([r["awayHT"] for r in train if r["awayHT"] is not None]),
      "homeSH":fit_alpha([r["homeSH"] for r in train if r["homeSH"] is not None]),
      "awaySH":fit_alpha([r["awaySH"] for r in train if r["awaySH"] is not None]),
    }
    results=[]; all_predictions=[]
    model_names=["production_poisson","poisson","negative_binomial","logistic","hist_gradient_boosting"]
    for market,label,family in MARKETS:
        def eligible(source):
            selected=[r for r in source if market in r["labels"] and
              r["features"]["home_n"]>=MIN_PRIOR and r["features"]["away_n"]>=MIN_PRIOR]
            if family in ("ht","sh","both"):
                selected=[r for r in selected if r["homeHT"] is not None and r["awayHT"] is not None]
            return selected
        tr=eligible(train); dv=eligible(development); cf=eligible(confirmation)
        if len(tr)<100 or len(dv)<20 or len(cf)<30: continue
        ytr=np.array([r["labels"][market] for r in tr],dtype=int)
        ydv=np.array([r["labels"][market] for r in dv],dtype=int)
        ycf=np.array([r["labels"][market] for r in cf],dtype=int)
        prev=float(ytr.mean())
        market_preds={}
        production_dev=np.asarray([production_by_event.get(r["eventId"],{}).get(market,np.nan) for r in dv],dtype=float)
        production_cf=np.asarray([production_by_event.get(r["eventId"],{}).get(market,np.nan) for r in cf],dtype=float)
        if np.isfinite(production_dev).all() and np.isfinite(production_cf).all():
            market_preds["production_poisson"]={"development":production_dev,"confirmation":production_cf}
        for model in ("poisson","negative_binomial"):
            kind="poisson" if model=="poisson" else "nb"
            market_preds[model]={
              "development":np.asarray([event_prob(market,r,kind,alphas) for r in dv],dtype=float),
              "confirmation":np.asarray([event_prob(market,r,kind,alphas) for r in cf],dtype=float)
            }
        Xtr=np.asarray([r["x"] for r in tr],dtype=float)
        Xdv=np.asarray([r["x"] for r in dv],dtype=float)
        Xcf=np.asarray([r["x"] for r in cf],dtype=float)
        if len(np.unique(ytr))>=2:
            try:
                logit=make_pipeline(SimpleImputer(strategy="median"),StandardScaler(),
                    LogisticRegression(max_iter=1500,C=.5,class_weight=None))
                logit.fit(Xtr,ytr)
                market_preds["logistic"]={
                  "development":logit.predict_proba(Xdv)[:,1],
                  "confirmation":logit.predict_proba(Xcf)[:,1]
                }
            except Exception: pass
            try:
                hgb=make_pipeline(SimpleImputer(strategy="median"),
                    HistGradientBoostingClassifier(max_iter=160,learning_rate=.05,max_leaf_nodes=15,
                      l2_regularization=1.0,random_state=42))
                hgb.fit(Xtr,ytr)
                market_preds["hist_gradient_boosting"]={
                  "development":hgb.predict_proba(Xdv)[:,1],
                  "confirmation":hgb.predict_proba(Xcf)[:,1]
                }
            except Exception: pass
        per_model={}
        for model,pair in market_preds.items():
            devmet=metrics(ydv,pair["development"],prev)
            confmet=metrics(ycf,pair["confirmation"],prev)
            per_model[model]={"development":devmet,"confirmation":confmet}
            for split,source,labels,probs in (
                ("development",dv,ydv,pair["development"]),
                ("confirmation",cf,ycf,pair["confirmation"])
            ):
                for r,yy,pp in zip(source,labels,probs):
                    all_predictions.append({"model":model,"split":split,"market":market,
                      "label":int(yy),"probability":float(pp),"train_positive_rate":prev,
                      "eventId":r["eventId"],"league":r["league"],"date":r["date"]})
        per_league={}
        for league in sorted(set(r["league"] for r in cf)):
            ix=[i for i,r in enumerate(cf) if r["league"]==league]
            league_train=[r for r in tr if r["league"]==league]
            if len(ix)<10 or not league_train: continue
            league_train_prev=float(np.mean([r["labels"][market] for r in league_train]))
            league_base=int(league_train_prev>=.5)
            league_base_acc=float(np.mean(ycf[ix]==league_base))
            per_league[league]={"n":len(ix),"actual_rate":round(float(ycf[ix].mean()),4),
              "train_positive_rate":round(league_train_prev,4),
              "models":{model:{"accuracy":round(float(np.mean((pair["confirmation"][ix]>=.5)==ycf[ix])),4),
                "majority_baseline_accuracy":round(league_base_acc,4),
                "accuracy_lift_pp":round((float(np.mean((pair["confirmation"][ix]>=.5)==ycf[ix]))-league_base_acc)*100,2),
                "brier":round(float(np.mean((pair["confirmation"][ix]-ycf[ix])**2)),5)}
                for model,pair in market_preds.items()}}
        for model in market_preds:
            lifts=[entry["models"][model]["accuracy_lift_pp"] for entry in per_league.values()]
            positive=sum(x>0 for x in lifts)
            per_model[model]["confirmation"]["leagues_evaluated"]=len(lifts)
            per_model[model]["confirmation"]["leagues_positive_lift"]=positive
            per_model[model]["confirmation"]["positive_league_lift_rate"]=round(positive/len(lifts),4) if lifts else None
        results.append({"market":market,"label":label,"family":family,"train_n":len(tr),
          "development_n":len(dv),"confirmation_n":len(cf),
          "train_positive_rate":round(prev,4),
          "status":"meets_1000_confirmation_target" if len(cf)>=1000 else "below_1000_confirmation_target",
          "models":per_model,"per_league":per_league})
    # Development-only multiple-testing correction and candidate selection.
    for model in model_names:
        indexes=[i for i,x in enumerate(results) if model in x["models"]]
        adjusted=holm([results[i]["models"][model]["development"]["mcnemar_p_vs_majority"] for i in indexes])
        for i,padj in zip(indexes,adjusted):
            results[i]["models"][model]["development"]["holm_p_vs_majority"]=round(padj,6)
    shortlist=[]
    for model in model_names:
        eligible=[]
        for item in results:
            if model not in item["models"]: continue
            met=item["models"][model]["development"]
            lift=met["accuracy"]-met["majority_baseline_accuracy"]
            skill=met["brier_skill_vs_train_rate"]
            if lift>0 and skill is not None and skill>0:
                eligible.append((skill,item))
        eligible.sort(key=lambda x:x[0],reverse=True)
        for skill,item in eligible[:3]:
            shortlist.append({"model":model,"market":item["market"],"label":item["label"],
              "development_brier_skill":skill,
              "development_accuracy_lift_pp":round((item["models"][model]["development"]["accuracy"]-
                item["models"][model]["development"]["majority_baseline_accuracy"])*100,2)})
    # Confirmation correction is applied only to the preselected development shortlist.
    for model in model_names:
        selected=[x for x in shortlist if x["model"]==model]
        indexed=[]
        for candidate in selected:
            item=next(x for x in results if x["market"]==candidate["market"])
            indexed.append(item)
        adjusted=holm([x["models"][model]["confirmation"]["mcnemar_p_vs_majority"] for x in indexed])
        for item,padj in zip(indexed,adjusted):
            met=item["models"][model]["confirmation"]
            met["holm_p_shortlist_confirmation"]=round(padj,6)
            stability=met.get("positive_league_lift_rate")
            stability_ok=(stability is not None and stability>=0.60 and met.get("leagues_evaluated",0)>=15)
            passed=(met["accuracy"]>met["majority_baseline_accuracy"] and
              met["brier_skill_vs_train_rate"] is not None and met["brier_skill_vs_train_rate"]>0 and padj<0.05 and
              item["confirmation_n"]>=1000 and stability_ok)
            for candidate in shortlist:
                if candidate["model"]==model and candidate["market"]==item["market"]:
                    candidate["confirmation_holm_p"]=round(padj,6)
                    candidate["confirmation_accuracy"]=met["accuracy"]
                    candidate["confirmation_majority_baseline"]=met["majority_baseline_accuracy"]
                    candidate["confirmation_brier_skill"]=met["brier_skill_vs_train_rate"]
                    candidate["positive_league_lift_rate"]=stability
                    candidate["leagues_positive_lift"]=met.get("leagues_positive_lift")
                    candidate["leagues_evaluated"]=met.get("leagues_evaluated")
                    candidate["confirmation_passes_predeclared_gate"]=bool(passed)
    # Predeclared best-market-per-fixture policy is evaluated separately on development and confirmation.
    best_pick={}
    for model in model_names:
        best_pick[model]={}
        for split in ("development","confirmation"):
            preds=[p for p in all_predictions if p["model"]==model and p["split"]==split]
            grouped=defaultdict(list)
            for p in preds: grouped[p["eventId"]].append(p)
            picks=[]
            for event,items in grouped.items():
                chosen=max(items,key=lambda x:max(x["probability"],1-x["probability"]))
                confidence=max(chosen["probability"],1-chosen["probability"])
                correct=(chosen["probability"]>=.5)==bool(chosen["label"])
                base_prediction=int(chosen["train_positive_rate"]>=.5)
                base_correct=(base_prediction==int(chosen["label"]))
                picks.append({"eventId":event,"confidence":confidence,"correct":bool(correct),
                  "base_correct":bool(base_correct),"market":chosen["market"]})
            best_pick[model][split]={}
            for threshold in (.5,.7,.8,.9):
                selected=[x for x in picks if x["confidence"]>=threshold]
                if selected:
                    n01=sum(x["correct"] and not x["base_correct"] for x in selected)
                    n10=sum((not x["correct"]) and x["base_correct"] for x in selected)
                    pval=float(binomtest(n01,n01+n10,.5,alternative="greater").pvalue) if n01+n10 else 1.0
                    acc=float(np.mean([x["correct"] for x in selected]))
                    base_acc=float(np.mean([x["base_correct"] for x in selected]))
                else:
                    n01=n10=0; pval=None; acc=base_acc=None
                best_pick[model][split][str(threshold)]={"n":len(selected),
                  "coverage":round(len(selected)/len(picks),4) if picks else None,
                  "accuracy":round(acc,4) if acc is not None else None,
                  "majority_baseline_accuracy":round(base_acc,4) if base_acc is not None else None,
                  "lift_vs_selected_market_baseline_pp":round((acc-base_acc)*100,2) if acc is not None else None,
                  "mcnemar_p_vs_selected_market_baseline":pval,
                  "model_correct_baseline_wrong":n01,"model_wrong_baseline_correct":n10,
                  "ci95":wilson(sum(x["correct"] for x in selected),len(selected))}
    report={
      "generatedAt":datetime.utcnow().isoformat()+"Z",
      "source":"ESPN public soccer API only",
      "noOddsUsed":True,
      "enginePolicy":"production_poisson calls the existing production computeTeamStrengths, calculateShrunkPoissonPrediction, calculateHtFtPoissonPrediction and matrix functions read-only. Historical xG, congestion, red-card and player-absence inputs are unavailable in this ESPN-only dataset, so the production core is tested with goals-only prior records and neutral adjustment multipliers. The separate poisson and negative_binomial entries are research challengers, not the production engine.",
      "split":"Chronological 60/10/30 by UTC-date groups within each competition: earliest 60% train, next 10% development, latest 30% untouched confirmation. No same-date fixtures straddle a cohort. Features use only matches at least six hours before kickoff.",
      "featurePolicy":"Rolling prior-only team form and league baselines; minimum three prior matches for both teams; every feature source match must be at least six hours before kickoff; period-1/period-2 labels and features require valid exactly-two-period match records.",
      "periodInterpretation":"The ESPN response collected here exposes two ordered period values but no explicit period label in the returned linescore objects. Reports therefore call these period 1 and period 2, not verified half-time/second-half labels. No half-market adoption claim is allowed until period semantics are independently confirmed.",
      "candidateSelectionPolicy":"For each engine, select up to three markets on development only where accuracy exceeds the training-majority baseline and Brier skill is positive; rank by development Brier skill. Confirmation Holm correction is applied only across that preselected shortlist for each engine.",
      "dataset":{"collected":raw["totals"],"productionPredictionCount":production["counts"]["predictions"],"productionPredictionFailures":production["counts"]["failed"],"modelRows":len(rows),"trainRows":len(train),
        "developmentRows":len(development),"confirmationRows":len(confirmation),
        "competitions":len(set(r["league"] for r in rows)),"featureCount":len(feature_names),
        "dateMin":min(r["date"] for r in rows) if rows else None,"dateMax":max(r["date"] for r in rows) if rows else None},
      "dispersionAlpha":alphas,
      "markets":results,
      "developmentShortlist":shortlist,
      "bestMarketPerFixture":best_pick,
      "warning":"Confirmation is not used to choose the shortlist. The per-fixture max-confidence policy is predeclared but screens correlated markets, so its result still requires a further untouched temporal replication. No market is approved automatically."
    }
    os.makedirs("artifacts",exist_ok=True)
    with open(OUT_JSON,"w") as f: json.dump(report,f,indent=2)
    lines=["# Market Discovery Walk-Forward Results","",
      "Generated: "+report["generatedAt"],
      "Source: ESPN public soccer API only. No odds/bookmaker data.",
      "",
      "## Dataset",
      "",
      json.dumps(report["dataset"],indent=2),
      "",
      "## Development shortlist (selection uses development only)",
      "",
      "| Engine | Market | Development Brier skill | Accuracy lift (pp) | Confirmation accuracy | Confirmation majority | Confirmation Brier skill | Holm p | Positive leagues | Gate pass |",
      "|---|---|---:|---:|---:|---:|---:|---:|---:|---|"]
    for c in shortlist:
        lines.append("| "+c["model"]+" | "+c["label"]+" | "+str(c["development_brier_skill"])+" | "+
          str(c["development_accuracy_lift_pp"])+" | "+str(c.get("confirmation_accuracy"))+" | "+
          str(c.get("confirmation_majority_baseline"))+" | "+str(c.get("confirmation_brier_skill"))+" | "+
          str(c.get("confirmation_holm_p"))+" | "+str(c.get("leagues_positive_lift"))+"/"+str(c.get("leagues_evaluated"))+" | "+
          str(c.get("confirmation_passes_predeclared_gate"))+" |")
    lines += ["","## All-market development and untouched confirmation results","",
      "| Market | Train | Dev | Confirm | Engine | Dev Acc / Base | Dev Brier skill | Dev Holm p | Confirm Acc / Base | Confirm Brier | Confirm LogLoss | Confirm ECE |",
      "|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|"]
    for item in results:
      for model,met in item["models"].items():
        dmet=met["development"]; cmet=met["confirmation"]
        lines.append("| "+item["label"]+" | "+str(item["train_n"])+" | "+str(item["development_n"])+" | "+
          str(item["confirmation_n"])+" | "+model+" | "+str(dmet["accuracy"])+" / "+
          str(dmet["majority_baseline_accuracy"])+" | "+str(dmet["brier_skill_vs_train_rate"])+" | "+
          str(dmet.get("holm_p_vs_majority"))+" | "+str(cmet["accuracy"])+" / "+
          str(cmet["majority_baseline_accuracy"])+" | "+str(cmet["brier"])+" | "+
          str(cmet["logloss"])+" | "+str(cmet["ece10"])+" |")
    lines += ["","## Best market per fixture by maximum confidence","",
      "| Engine | Cohort | Threshold | Selected | Coverage | Accuracy | Same-market majority | Lift (pp) | McNemar p | 95% CI |",
      "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for model,cohorts in best_pick.items():
      for split,levels in cohorts.items():
        for threshold,met in levels.items():
          lines.append("| "+model+" | "+split+" | "+threshold+" | "+str(met["n"])+" | "+
            str(met["coverage"])+" | "+str(met["accuracy"])+" | "+
            str(met["majority_baseline_accuracy"])+" | "+
            str(met["lift_vs_selected_market_baseline_pp"])+" | "+
            str(met["mcnemar_p_vs_selected_market_baseline"])+" | "+str(met["ci95"])+" |")
    lines += ["","## Interpretation rules","","- The development cohort alone selects the shortlist; the latest confirmation cohort is untouched by candidate selection.",
      "- Confirmation Holm correction is performed across the preselected candidates within each engine.",
      "- A candidate must also beat its training-majority baseline in at least 60% of competitions with sufficient confirmation data (at least 15 competitions evaluated).",
      "- Accuracy is compared with the majority-class baseline learned from the training cohort.",
      "- Brier, LogLoss and ECE evaluate probability quality; a high raw hit rate is not sufficient.",
      "- Confidence-filtered results must be read with coverage and sample count.",
      "- Each market must have at least 1,000 untouched confirmation fixtures to meet the sample gate.",
      "- ESPN period 1/2 are not called first/second half until the source semantics are independently verified.",
      "- The per-fixture max-confidence policy is still subject to selection bias across correlated markets and needs a further untouched replication.",
      "- No market is approved automatically."]
    with open(OUT_MD,"w") as f: f.write("\n".join(lines))
    print("\n".join(lines))

if __name__=="__main__": main()
