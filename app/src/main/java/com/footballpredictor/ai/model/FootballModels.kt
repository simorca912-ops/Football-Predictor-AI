package com.footballpredictor.ai.model

data class LeagueInfo(
    val slug: String,
    val nameAr: String,
    val nameEn: String,
    val countryAr: String
)

data class TeamSummary(
    val id: String,
    val nameEn: String,
    val nameAr: String,
    val shortName: String,
    val abbreviation: String,
    val logo: String?,
    val color: String?
)

data class UpcomingFixture(
    val id: String,
    val date: String,
    val homeTeamId: String,
    val awayTeamId: String,
    val homeTeamName: String,
    val awayTeamName: String,
    val homeLogo: String?,
    val awayLogo: String?
)

enum class MatchResult {
    W, D, L
}

data class MatchRecord(
    val id: String,
    val date: String,
    val isHome: Boolean,
    val opponentId: String,
    val opponentNameEn: String,
    val opponentNameAr: String,
    val opponentLogo: String?,
    val opponentRank: Int?,
    val opponentPPG: Double?,
    val goalsFor: Int,
    val goalsAgainst: Int,
    val result: MatchResult,
    val xG: Double?,
    val xGA: Double?,
    val shots: Double?,
    val shotsOnTarget: Double?,
    val possession: Double?,
    val redCards: Double?
)

data class SplitStats(
    val played: Int,
    val wins: Int,
    val draws: Int,
    val losses: Int,
    val goalsFor: Int,
    val goalsAgainst: Int,
    val avgGoalsFor: Double?,
    val avgGoalsAgainst: Double?,
    val cleanSheets: Int
)

enum class InjuryType {
    INJURY, SUSPENSION
}

data class InjuryOrSuspension(
    val playerName: String,
    val position: String?,
    val status: String,
    val type: InjuryType,
    val reason: String?,
    val source: String
)

data class LineupPlayer(
    val name: String,
    val jersey: String?,
    val position: String?,
    val starter: Boolean
)

data class TeamLineupInfo(
    val formation: String?,
    val starters: List<LineupPlayer>,
    val isOfficialUpcoming: Boolean,
    val matchDate: String?,
    val source: String
)

data class CongestionMetrics(
    val daysSinceLastMatch: Int?,
    val restDaysBetweenLastTwo: Int?,
    val matchesInLast14Days: Int,
    val daysToNextMatch: Int?,
    val nextMatchDate: String?,
    val level: String,
    val fatigueLabel: String
)

data class TeamDetailedAnalysis(
    val team: TeamSummary,
    val leagueRank: Int?,
    val leaguePoints: Int?,
    val last5Matches: List<MatchRecord>,
    val last5Overall: SplitStats,
    val last5Home: SplitStats,
    val last5Away: SplitStats,
    val seasonHome: SplitStats?,
    val seasonAway: SplitStats?,
    val avgXG: Double?,
    val avgXGA: Double?,
    val avgShots: Double?,
    val avgShotsOnTarget: Double?,
    val avgPossession: Double?,
    val attackStrength: Double,
    val defenseStrength: Double,
    val opponentQualityScore: Double?,
    val opponentQualityLabel: String,
    val recentFormSequence: List<MatchResult>,
    val recentFormPoints: Int,
    val congestion: CongestionMetrics,
    val injuriesAndSuspensions: List<InjuryOrSuspension>,
    val injuriesFeedAvailable: Boolean,
    val lineup: TeamLineupInfo?
)

data class CorrectScorePrediction(
    val homeGoals: Int,
    val awayGoals: Int,
    val probability: Double
)

data class PoissonPrediction(
    val lambdaHome: Double,
    val lambdaAway: Double,
    val homeWinProb: Double,
    val drawProb: Double,
    val awayWinProb: Double,
    val over15Prob: Double,
    val over25Prob: Double,
    val under35Prob: Double,
    val bttsYesProb: Double,
    val bttsNoProb: Double,
    val topCorrectScores: List<CorrectScorePrediction>,
    val leagueAvgHomeGoals: Double,
    val leagueAvgAwayGoals: Double,
    val usedLeagueBaselineFallback: Boolean
)

data class OddsComparisonRow(
    val marketKey: String,
    val label: String,
    val modelProb: Double,
    val decimalOdds: Double?,
    val impliedProb: Double?,
    val edgePct: Double?,
    val expectedValuePct: Double?
)

data class MarketOddsData(
    val available: Boolean,
    val provider: String?,
    val fetchedAt: String?,
    val upcomingEventId: String?,
    val upcomingEventDate: String?,
    val homeDecimal: Double?,
    val drawDecimal: Double?,
    val awayDecimal: Double?,
    val overUnderLine: Double?,
    val overDecimal: Double?,
    val underDecimal: Double?,
    val comparisons: List<OddsComparisonRow>
)

data class DataSourceRecord(
    val name: String,
    val scope: String,
    val status: String,
    val updatedAt: String
)

data class DataQualityCheck(
    val key: String,
    val label: String,
    val available: Boolean,
    val detail: String
)

data class DataQualityReport(
    val score: Int,
    val reliabilityLabel: String,
    val checks: List<DataQualityCheck>
)

data class MissingDataWarning(
    val code: String,
    val title: String,
    val message: String
)

data class PredictionResponse(
    val league: LeagueInfo,
    val home: TeamDetailedAnalysis,
    val away: TeamDetailedAnalysis,
    val poisson: PoissonPrediction,
    val odds: MarketOddsData,
    val dataQuality: DataQualityReport,
    val warnings: List<MissingDataWarning>,
    val generatedAt: String,
    val sourcesUsed: List<String>,
    val sourceRecords: List<DataSourceRecord>
)
