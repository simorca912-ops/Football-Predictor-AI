package com.footballpredictor.ai.domain

import com.footballpredictor.ai.model.CorrectScorePrediction
import com.footballpredictor.ai.model.MatchRecord
import com.footballpredictor.ai.model.MatchResult
import com.footballpredictor.ai.model.OddsComparisonRow
import com.footballpredictor.ai.model.PoissonPrediction
import com.footballpredictor.ai.model.SplitStats
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.round

object PoissonModel {

    private fun round1(value: Double): Double = round(value * 10.0) / 10.0
    private fun round2(value: Double): Double = round(value * 100.0) / 100.0
    private fun round3(value: Double): Double = round(value * 1000.0) / 1000.0

    private fun factorial(n: Int): Double {
        var res = 1.0
        for (i in 2..n) res *= i
        return res
    }

    fun poissonPmf(k: Int, lambda: Double): Double {
        if (lambda <= 0.0) return if (k == 0) 1.0 else 0.0
        return (exp(-lambda) * lambda.pow(k)) / factorial(k)
    }

    fun americanToDecimalOdds(americanRaw: String?): Double? {
        if (americanRaw.isNullOrBlank()) return null
        val num = americanRaw.trim().toDoubleOrNull() ?: return null
        if (!num.isFinite() || num == 0.0) return null
        val dec = if (num > 0) 1.0 + num / 100.0 else 1.0 + 100.0 / abs(num)
        return round2(dec)
    }

    fun computeOddsEvRow(
        marketKey: String,
        label: String,
        modelProb: Double,
        decimalOdds: Double?
    ): OddsComparisonRow {
        if (decimalOdds == null || !decimalOdds.isFinite() || decimalOdds <= 1.0) {
            return OddsComparisonRow(
                marketKey = marketKey,
                label = label,
                modelProb = modelProb,
                decimalOdds = null,
                impliedProb = null,
                edgePct = null,
                expectedValuePct = null
            )
        }
        val impliedProb = round1((1.0 / decimalOdds) * 100.0)
        val edgePct = round1(modelProb - impliedProb)
        val expectedValuePct = round1(((modelProb / 100.0) * decimalOdds - 1.0) * 100.0)
        return OddsComparisonRow(
            marketKey = marketKey,
            label = label,
            modelProb = modelProb,
            decimalOdds = round2(decimalOdds),
            impliedProb = impliedProb,
            edgePct = edgePct,
            expectedValuePct = expectedValuePct
        )
    }

    fun computeSplitStats(matches: List<MatchRecord>): SplitStats {
        var wins = 0
        var draws = 0
        var losses = 0
        var goalsFor = 0
        var goalsAgainst = 0
        var cleanSheets = 0

        for (m in matches) {
            when (m.result) {
                MatchResult.W -> wins++
                MatchResult.D -> draws++
                MatchResult.L -> losses++
            }
            goalsFor += m.goalsFor
            goalsAgainst += m.goalsAgainst
            if (m.goalsAgainst == 0) cleanSheets++
        }

        val played = matches.size
        return SplitStats(
            played = played,
            wins = wins,
            draws = draws,
            losses = losses,
            goalsFor = goalsFor,
            goalsAgainst = goalsAgainst,
            avgGoalsFor = if (played > 0) round2(goalsFor.toDouble() / played) else null,
            avgGoalsAgainst = if (played > 0) round2(goalsAgainst.toDouble() / played) else null,
            cleanSheets = cleanSheets
        )
    }

    data class StrengthOutput(
        val attackStrength: Double,
        val defenseStrength: Double,
        val opponentQualityScore: Double?,
        val opponentQualityLabel: String
    )

    fun computeTeamStrengths(
        last5Matches: List<MatchRecord>,
        venueMatchesLast5: List<MatchRecord>,
        seasonVenueSplit: SplitStats?,
        leagueAvgScoredForVenue: Double,
        leagueAvgConcededForVenue: Double,
        congestionPenaltyFactor: Double
    ): StrengthOutput {
        var weightSum = 0.0
        var weightedGF = 0.0
        var weightedGA = 0.0
        var oppPpgSum = 0.0
        var oppPpgCount = 0

        val recencyBase = listOf(0.75, 0.85, 0.95, 1.10, 1.25)
        val n = last5Matches.size

        last5Matches.forEachIndexed { idx, m ->
            val recencyW = if (n <= 5) recencyBase[max(0, 5 - n + idx)] else 1.0
            var oppFactorAttack = 1.0
            var oppFactorDefense = 1.0

            val ppg = m.opponentPPG
            if (ppg != null && ppg.isFinite()) {
                oppPpgSum += ppg
                oppPpgCount++
                val normalized = max(0.75, min(1.25, ppg / 1.35))
                oppFactorAttack = 0.85 + 0.15 * normalized
                oppFactorDefense = 1.15 - 0.15 * normalized
            }

            weightedGF += m.goalsFor * recencyW * oppFactorAttack
            weightedGA += m.goalsAgainst * recencyW * oppFactorDefense
            weightSum += recencyW
        }

        val recentAvgGF = if (weightSum > 0) weightedGF / weightSum else leagueAvgScoredForVenue
        val recentAvgGA = if (weightSum > 0) weightedGA / weightSum else leagueAvgConcededForVenue

        var venueAvgGF = recentAvgGF
        var venueAvgGA = recentAvgGA

        val recentVenuePlayed = venueMatchesLast5.size
        val recentVenueGF = if (recentVenuePlayed > 0) {
            venueMatchesLast5.sumOf { it.goalsFor }.toDouble() / recentVenuePlayed
        } else null
        val recentVenueGA = if (recentVenuePlayed > 0) {
            venueMatchesLast5.sumOf { it.goalsAgainst }.toDouble() / recentVenuePlayed
        } else null

        if (seasonVenueSplit != null && seasonVenueSplit.played >= 3 &&
            seasonVenueSplit.avgGoalsFor != null && seasonVenueSplit.avgGoalsAgainst != null
        ) {
            if (recentVenueGF != null && recentVenueGA != null) {
                venueAvgGF = 0.65 * seasonVenueSplit.avgGoalsFor + 0.35 * recentVenueGF
                venueAvgGA = 0.65 * seasonVenueSplit.avgGoalsAgainst + 0.35 * recentVenueGA
            } else {
                venueAvgGF = seasonVenueSplit.avgGoalsFor
                venueAvgGA = seasonVenueSplit.avgGoalsAgainst
            }
        } else if (recentVenueGF != null && recentVenueGA != null) {
            venueAvgGF = recentVenueGF
            venueAvgGA = recentVenueGA
        }

        val blendedGF = 0.55 * recentAvgGF + 0.45 * venueAvgGF
        val blendedGA = 0.55 * recentAvgGA + 0.45 * venueAvgGA

        val baseScored = max(0.6, leagueAvgScoredForVenue)
        val baseConceded = max(0.6, leagueAvgConcededForVenue)

        val rawAttack = (blendedGF / baseScored) * congestionPenaltyFactor
        val rawDefense = (blendedGA / baseConceded) / max(0.9, congestionPenaltyFactor)

        val attackStrength = round3(max(0.45, min(2.15, 0.85 * rawAttack + 0.15)))
        val defenseStrength = round3(max(0.45, min(2.15, 0.85 * rawDefense + 0.15)))

        val oppQualityScore = if (oppPpgCount > 0) round2(oppPpgSum / oppPpgCount) else null
        val oppQualityLabel = when {
            oppQualityScore == null -> "غير متاح"
            oppQualityScore >= 1.75 -> "منافسون أقوياء جداً"
            oppQualityScore >= 1.35 -> "منافسون متوسطون إلى أقوياء"
            oppQualityScore >= 1.0 -> "منافسون متوسطون"
            else -> "منافسون من النصف السفلي"
        }

        return StrengthOutput(
            attackStrength = attackStrength,
            defenseStrength = defenseStrength,
            opponentQualityScore = oppQualityScore,
            opponentQualityLabel = oppQualityLabel
        )
    }

    fun calculatePrediction(
        homeAttackStrength: Double,
        homeDefenseStrength: Double,
        awayAttackStrength: Double,
        awayDefenseStrength: Double,
        leagueAvgHomeGoals: Double,
        leagueAvgAwayGoals: Double,
        usedLeagueBaselineFallback: Boolean
    ): PoissonPrediction {
        val rawLambdaHome = homeAttackStrength * awayDefenseStrength * leagueAvgHomeGoals
        val rawLambdaAway = awayAttackStrength * homeDefenseStrength * leagueAvgAwayGoals

        val lambdaHome = round2(max(0.25, min(4.2, rawLambdaHome)))
        val lambdaAway = round2(max(0.25, min(4.2, rawLambdaAway)))

        val maxGoals = 8
        var homeWin = 0.0
        var draw = 0.0
        var awayWin = 0.0
        var over15 = 0.0
        var over25 = 0.0
        var under35 = 0.0
        var bttsYes = 0.0
        var totalMass = 0.0

        val scoreProbs = mutableListOf<CorrectScorePrediction>()

        for (h in 0..maxGoals) {
            val ph = poissonPmf(h, lambdaHome)
            for (a in 0..maxGoals) {
                val pa = poissonPmf(a, lambdaAway)
                val p = ph * pa
                totalMass += p

                when {
                    h > a -> homeWin += p
                    h == a -> draw += p
                    else -> awayWin += p
                }

                val totalGoals = h + a
                if (totalGoals > 1.5) over15 += p
                if (totalGoals > 2.5) over25 += p
                if (totalGoals < 3.5) under35 += p
                if (h > 0 && a > 0) bttsYes += p

                scoreProbs.add(CorrectScorePrediction(h, a, p))
            }
        }

        val norm = if (totalMass > 0.0) totalMass else 1.0
        fun toPct(v: Double): Double = round1((v / norm) * 100.0)

        val homeWinProb = toPct(homeWin)
        val drawProb = toPct(draw)
        val awayWinProb = round1(max(0.0, 100.0 - homeWinProb - drawProb))

        val bttsYesProb = toPct(bttsYes)
        val bttsNoProb = round1(max(0.0, 100.0 - bttsYesProb))

        val topScores = scoreProbs
            .sortedByDescending { it.probability }
            .take(5)
            .map {
                CorrectScorePrediction(
                    homeGoals = it.homeGoals,
                    awayGoals = it.awayGoals,
                    probability = round1((it.probability / norm) * 100.0)
                )
            }

        return PoissonPrediction(
            lambdaHome = lambdaHome,
            lambdaAway = lambdaAway,
            homeWinProb = homeWinProb,
            drawProb = drawProb,
            awayWinProb = awayWinProb,
            over15Prob = toPct(over15),
            over25Prob = toPct(over25),
            under35Prob = toPct(under35),
            bttsYesProb = bttsYesProb,
            bttsNoProb = bttsNoProb,
            topCorrectScores = topScores,
            leagueAvgHomeGoals = round2(leagueAvgHomeGoals),
            leagueAvgAwayGoals = round2(leagueAvgAwayGoals),
            usedLeagueBaselineFallback = usedLeagueBaselineFallback
        )
    }
}
