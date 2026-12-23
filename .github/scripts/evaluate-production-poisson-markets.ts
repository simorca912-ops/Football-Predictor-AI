import fs from 'node:fs/promises';
import {
  buildUnifiedPoissonMatrix,
  calculateHtFtPoissonPrediction,
  calculateShrunkPoissonPrediction,
  computeSplitStats,
  computeTeamStrengths,
  poissonPmf,
} from '../../src/shared/poisson.ts';
import type { MatchRecord } from '../../src/shared/types.ts';
import { computeHalfTimeTeamStats } from '../../src/shared/bestBet.ts';

type RawMatch = {
  league: string; eventId: string; date: string; match: string;
  homeTeamId: string; awayTeamId: string; homeTeam: string | null; awayTeam: string | null;
  homeFT: number; awayFT: number;
  homePeriods: Array<{value:number|null}> | null;
  awayPeriods: Array<{value:number|null}> | null;
  validTwoPeriods: boolean;
};

const INPUT=process.env.MARKET_DATASET_PATH??'artifacts/market-discovery-historical-matches.json';
const OUTPUT=process.env.PRODUCTION_POISSON_OUTPUT_PATH??'artifacts/production-poisson-market-predictions.json';
const GRID_MAX=14;

function parseDate(value:string):number {
  return new Date(value).getTime();
}
function key(league:string,teamId:string):string { return league+'|'+teamId; }
function result(gf:number,ga:number):'W'|'D'|'L' { return gf>ga?'W':gf<ga?'L':'D'; }
function makeRecord(m:RawMatch,isHome:boolean):MatchRecord {
  const gf=isHome?m.homeFT:m.awayFT;
  const ga=isHome?m.awayFT:m.homeFT;
  const oppId=isHome?m.awayTeamId:m.homeTeamId;
  const oppName=(isHome?m.awayTeam:m.homeTeam)??'Unknown';
  const firstFor=m.validTwoPeriods?(isHome?m.homePeriods![0].value:m.awayPeriods![0].value):null;
  const firstAgainst=m.validTwoPeriods?(isHome?m.awayPeriods![0].value:m.homePeriods![0].value):null;
  const secondFor=m.validTwoPeriods?(isHome?m.homePeriods![1].value:m.awayPeriods![1].value):null;
  const secondAgainst=m.validTwoPeriods?(isHome?m.awayPeriods![1].value:m.homePeriods![1].value):null;
  return {
    id:m.eventId,date:m.date,isHome,opponentId:oppId,opponentNameEn:oppName,
    opponentNameAr:oppName,opponentLogo:null,opponentRank:null,opponentPPG:null,
    goalsFor:gf,goalsAgainst:ga,result:result(gf,ga),
    xG:null,xGA:null,shots:null,shotsOnTarget:null,possession:null,redCards:null,
    firstHalfGoalsFor:firstFor,firstHalfGoalsAgainst:firstAgainst,
    secondHalfGoalsFor:secondFor,secondHalfGoalsAgainst:secondAgainst,
  };
}
function buildLeagueContext(prior:RawMatch[]) {
  const stats=new Map<string,{played:number;points:number;gf:number;ga:number}>();
  let homeGoals=0,awayGoals=0,fixtures=0;
  for(const m of prior) {
    const hg=m.homeFT,ag=m.awayFT;
    if(!Number.isFinite(hg)||!Number.isFinite(ag)||hg<0||ag<0) continue;
    homeGoals+=hg;awayGoals+=ag;fixtures++;
    const h=stats.get(m.homeTeamId)??{played:0,points:0,gf:0,ga:0};
    const a=stats.get(m.awayTeamId)??{played:0,points:0,gf:0,ga:0};
    h.played++;a.played++;
    h.points+=hg>ag?3:hg===ag?1:0;
    a.points+=ag>hg?3:ag===hg?1:0;
    h.gf+=hg;h.ga+=ag;a.gf+=ag;a.ga+=hg;
    stats.set(m.homeTeamId,h);stats.set(m.awayTeamId,a);
  }
  const ppg=new Map<string,number>();
  for(const [id,s] of stats) if(s.played>0) ppg.set(id,s.points/s.played);
  const ranked=[...stats.entries()].filter(([,s])=>s.played>0).sort((a,b)=>
    b[1].points-a[1].points ||
    (b[1].gf-b[1].ga)-(a[1].gf-a[1].ga) ||
    b[1].gf-a[1].gf
  );
  const ranks=new Map<string,number>();
  ranked.forEach(([id],i)=>ranks.set(id,i+1));
  const fallback=fixtures<20;
  return {
    leagueAvgHomeGoals:fallback?1.48:Number((homeGoals/fixtures).toFixed(3)),
    leagueAvgAwayGoals:fallback?1.18:Number((awayGoals/fixtures).toFixed(3)),
    usedLeagueBaselineFallback:fallback,
    ppg,ranks,leagueSize:Math.max(2,stats.size),fixtures,
  };
}
function withCurrentOpponentStandings(records:MatchRecord[],context:ReturnType<typeof buildLeagueContext>):MatchRecord[] {
  return records.map(r=>({...r,
    opponentPPG:context.ppg.get(r.opponentId)??null,
    opponentRank:context.ranks.get(r.opponentId)??null
  }));
}
function winToNil(lambdaHome:number,lambdaAway:number) {
  let home=0,away=0;
  for(let h=0;h<=GRID_MAX;h++) for(let a=0;a<=GRID_MAX;a++) {
    const p=poissonPmf(h,lambdaHome)*poissonPmf(a,lambdaAway);
    if(h>a&&a===0) home+=p;
    if(a>h&&h===0) away+=p;
  }
  return {home,away};
}
function prob(pct:number):number { return pct/100; }
function buildMarketProbabilities(homeLambda:number,awayLambda:number,
  homeHalf:ReturnType<typeof calculateHtFtPoissonPrediction>,
  awayUnused?:never) {
  const ft=buildUnifiedPoissonMatrix(homeLambda,awayLambda,14).markets;
  const p1=buildUnifiedPoissonMatrix(homeHalf.lambdaHome1H,homeHalf.lambdaAway1H,8).markets;
  const p2=buildUnifiedPoissonMatrix(homeHalf.lambdaHome2H,homeHalf.lambdaAway2H,8).markets;
  const nil=winToNil(homeLambda,awayLambda);
  const p1Over05=1-poissonPmf(0,homeHalf.lambdaHome1H)*poissonPmf(0,homeHalf.lambdaAway1H);
  const p2Over05=1-poissonPmf(0,homeHalf.lambdaHome2H)*poissonPmf(0,homeHalf.lambdaAway2H);
  return {
    ft_over_1_5:prob(ft.over15Prob),
    ft_over_3_5:prob(ft.over35Prob),
    home_team_over_0_5:prob(ft.homeScore1PlusProb),
    home_team_over_1_5:prob(ft.homeOver15Prob),
    away_team_over_0_5:prob(ft.awayScore1PlusProb),
    away_team_over_1_5:prob(ft.awayOver15Prob),
    home_clean_sheet:prob(ft.awayZeroGoalsProb),
    away_clean_sheet:prob(ft.homeZeroGoalsProb),
    home_win_to_nil:nil.home,
    away_win_to_nil:nil.away,
    ft_home_win:prob(ft.homeWinProb),
    ft_draw:prob(ft.drawProb),
    ft_away_win:prob(ft.awayWinProb),
    ht_over_0_5:p1Over05,
    ht_over_1_5:prob(p1.over15Prob),
    ht_over_2_5:prob(p1.over25Prob),
    ht_home_score:prob(p1.homeScore1PlusProb),
    ht_away_score:prob(p1.awayScore1PlusProb),
    ht_home_win:prob(p1.homeWinProb),
    ht_draw:prob(p1.drawProb),
    ht_away_win:prob(p1.awayWinProb),
    sh_over_0_5:p2Over05,
    sh_over_1_5:prob(p2.over15Prob),
    sh_home_score:prob(p2.homeScore1PlusProb),
    sh_away_score:prob(p2.awayScore1PlusProb),
    home_both_halves:(1-poissonPmf(0,homeHalf.lambdaHome1H))*(1-poissonPmf(0,homeHalf.lambdaHome2H)),
    away_both_halves:(1-poissonPmf(0,homeHalf.lambdaAway1H))*(1-poissonPmf(0,homeHalf.lambdaAway2H)),
  };
}

async function main() {
  const raw=JSON.parse(await fs.readFile(INPUT,'utf8')) as {matches:RawMatch[]};
  const matches=raw.matches.filter(m=>m.homeFT!==null&&m.awayFT!==null&&m.homeTeamId&&m.awayTeamId)
    .sort((a,b)=>parseDate(a.date)-parseDate(b.date));
  const byLeagueDate=new Map<string,RawMatch[]>();
  for(const m of matches) {
    const k=m.league+'|'+m.date.slice(0,10);
    const arr=byLeagueDate.get(k)??[];arr.push(m);byLeagueDate.set(k,arr);
  }
  const teamHistory=new Map<string,MatchRecord[]>();
  const leagueHistory=new Map<string,RawMatch[]>();
  const predictions:any[]=[];
  let skippedHistory=0,failed=0;
  const groups=[...byLeagueDate.entries()].sort((a,b)=>a[0].split('|')[1].localeCompare(b[0].split('|')[1]));
  for(const [groupKey,group] of groups) {
    const league=group[0].league;
    for(const m of group) {
      try {
        const cutoff=parseDate(m.date)-6*60*60*1000;
        const priorLeague=(leagueHistory.get(league)??[]).filter(x=>parseDate(x.date)<=cutoff);
        const context=buildLeagueContext(priorLeague);
        const homeAll=(teamHistory.get(key(league,m.homeTeamId))??[])
          .filter(x=>parseDate(x.date)<=cutoff);
        const awayAll=(teamHistory.get(key(league,m.awayTeamId))??[])
          .filter(x=>parseDate(x.date)<=cutoff);
        if(homeAll.length<3||awayAll.length<3) { skippedHistory++;continue; }
        const homePrior=withCurrentOpponentStandings(homeAll,context);
        const awayPrior=withCurrentOpponentStandings(awayAll,context);
        const home5=homePrior.slice(-5),away5=awayPrior.slice(-5);
        const home10=homePrior.slice(-10),away10=awayPrior.slice(-10);
        const homeSeason=computeSplitStats(homePrior);
        const awaySeason=computeSplitStats(awayPrior);
        const homeVenue=computeSplitStats(homePrior.filter(x=>x.isHome));
        const awayVenue=computeSplitStats(awayPrior.filter(x=>!x.isHome));
        const homeStrength=computeTeamStrengths({
          last5Matches:home5,last10Matches:home10,
          venueMatchesLast5:home5.filter(x=>x.isHome),
          venueMatchesLast10:home10.filter(x=>x.isHome),
          seasonVenueSplit:homeVenue,seasonOverallSplit:homeSeason,
          leagueAvgScoredForVenue:context.leagueAvgHomeGoals,
          leagueAvgConcededForVenue:context.leagueAvgAwayGoals,
          congestionPenaltyFactor:1.0,venue:'home'
        });
        const awayStrength=computeTeamStrengths({
          last5Matches:away5,last10Matches:away10,
          venueMatchesLast5:away5.filter(x=>!x.isHome),
          venueMatchesLast10:away10.filter(x=>!x.isHome),
          seasonVenueSplit:awayVenue,seasonOverallSplit:awaySeason,
          leagueAvgScoredForVenue:context.leagueAvgAwayGoals,
          leagueAvgConcededForVenue:context.leagueAvgHomeGoals,
          congestionPenaltyFactor:1.0,venue:'away'
        });
        const predicted=calculateShrunkPoissonPrediction({
          homeAttackStrength:homeStrength.rawAttackStrength,
          homeDefenseStrength:homeStrength.rawDefenseStrength,
          awayAttackStrength:awayStrength.rawAttackStrength,
          awayDefenseStrength:awayStrength.rawDefenseStrength,
          homeSampleMatches:Math.max(homeSeason.played,homeVenue.played,home5.length),
          awaySampleMatches:Math.max(awaySeason.played,awayVenue.played,away5.length),
          homeRank:context.ranks.get(m.homeTeamId)??null,
          awayRank:context.ranks.get(m.awayTeamId)??null,
          leagueSize:context.leagueSize,
          leagueAvgHomeGoals:context.leagueAvgHomeGoals,
          leagueAvgAwayGoals:context.leagueAvgAwayGoals,
          usedLeagueBaselineFallback:context.usedLeagueBaselineFallback
        });
        const homeHalf=computeHalfTimeTeamStats(home5);
        const awayHalf=computeHalfTimeTeamStats(away5);
        const half=calculateHtFtPoissonPrediction({
          lambdaHomeFullTime:predicted.poisson.lambdaHome,
          lambdaAwayFullTime:predicted.poisson.lambdaAway,
          homeHalfTimeStats:homeHalf,awayHalfTimeStats:awayHalf,
          homeNameAr:m.homeTeam??'Home',awayNameAr:m.awayTeam??'Away'
        });
        predictions.push({
          eventId:m.eventId,league:m.league,date:m.date,
          lambdaHome:predicted.poisson.lambdaHome,lambdaAway:predicted.poisson.lambdaAway,
          homePriorN:homeAll.length,awayPriorN:awayAll.length,
          markets:buildMarketProbabilities(predicted.poisson.lambdaHome,predicted.poisson.lambdaAway,half)
        });
      } catch(e) {
        failed++;
      }
    }
    // Same-UTC-date fixtures are all predicted before any result from that date is added.
    for(const m of group) {
      const h=makeRecord(m,true),a=makeRecord(m,false);
      const hk=key(league,m.homeTeamId),ak=key(league,m.awayTeamId);
      teamHistory.set(hk,[...(teamHistory.get(hk)??[]),h]);
      teamHistory.set(ak,[...(teamHistory.get(ak)??[]),a]);
      const hist=leagueHistory.get(league)??[];
      hist.push(m);leagueHistory.set(league,hist);
    }
  }
  const output={
    generatedAt:new Date().toISOString(),
    source:"Exact existing production functions imported read-only from src/shared/poisson.ts and src/shared/bestBet.ts",
    noProductionFilesModified:true,
    noDatabaseWrites:true,
    noOddsUsed:true,
    limitations:"Historical ESPN dataset contains no xG, congestion, player-absence or red-card history inputs. This uses the production Poisson strength/shrinkage/rank/matrix functions with goals-only prior records and neutral congestion/absence multipliers. Period markets use the production 0.44-shrunk period split and are evaluated against ESPN ordered period 1/2 labels, not verified halftime labels.",
    counts:{fixtures:matches.length,predictions:predictions.length,skippedInsufficientPriorHistory:skippedHistory,failed},
    predictions
  };
  await fs.writeFile(OUTPUT,JSON.stringify(output,null,2));
  console.log(JSON.stringify({generatedAt:output.generatedAt,counts:output.counts,limitations:output.limitations},null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
