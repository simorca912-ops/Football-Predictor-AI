package com.footballpredictor.ai.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.footballpredictor.ai.domain.PoissonModel
import com.footballpredictor.ai.model.MatchRecord
import com.footballpredictor.ai.model.MatchResult
import com.footballpredictor.ai.model.PredictionResponse
import com.footballpredictor.ai.model.SplitStats
import com.footballpredictor.ai.model.TeamDetailedAnalysis
import com.footballpredictor.ai.ui.components.TeamLogo
import com.footballpredictor.ai.ui.theme.AppColors
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable
fun PredictionResultsScreen(
    data: PredictionResponse,
    selectedTab: Int,
    onSelectTab: (Int) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        MatchOverviewCard(data)

        if (data.warnings.isNotEmpty()) {
            Surface(
                color = AppColors.AmberBg,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, AppColors.Amber.copy(alpha = 0.45f))
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.WarningAmber,
                            contentDescription = null,
                            tint = AppColors.Amber,
                            modifier = Modifier.size(18.dp)
                        )
                        Text(
                            text = "تحذيرات شفافية ونقص البيانات",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            color = AppColors.Amber
                        )
                    }
                    data.warnings.forEach { w ->
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(AppColors.Canvas.copy(alpha = 0.7f))
                                .border(1.dp, AppColors.Amber.copy(alpha = 0.25f), RoundedCornerShape(12.dp))
                                .padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Text(
                                text = w.title,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                color = AppColors.Amber
                            )
                            Text(
                                text = w.message,
                                fontSize = 12.sp,
                                color = AppColors.TextPrimary,
                                lineHeight = 18.sp
                            )
                        }
                    }
                }
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(AppColors.Surface)
                .border(1.dp, AppColors.Border, RoundedCornerShape(12.dp))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            listOf("التوقعات", "التحليل", "التشكيل و5", "الموثوقية").forEachIndexed { idx, label ->
                val active = selectedTab == idx
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(42.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (active) AppColors.Emerald else Color.Transparent)
                        .clickable { onSelectTab(idx) },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = label,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (active) Color(0xFF052E16) else AppColors.TextSecondary,
                        maxLines = 1
                    )
                }
            }
        }

        when (selectedTab) {
            0 -> PoissonPredictionsSection(data)
            1 -> AdvancedAnalysisSection(data)
            2 -> Last5AndInjuriesSection(data)
            else -> DataQualitySection(data)
        }

        Spacer(modifier = Modifier.height(16.dp))
    }
}

@Composable
private fun MatchOverviewCard(data: PredictionResponse) {
    Surface(
        color = AppColors.Surface,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, AppColors.Border)
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = "${data.league.nameAr} · ${data.dataQuality.reliabilityLabel} (${data.dataQuality.score}%)",
                    fontSize = 12.sp,
                    color = AppColors.Emerald,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = formatDateTimeAr(data.generatedAt),
                    fontSize = 11.sp,
                    color = AppColors.TextMuted
                )
            }

            HorizontalDivider(color = AppColors.BorderSubtle)

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(
                    modifier = Modifier.weight(1f),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    TeamLogo(logoUrl = data.home.team.logo, teamName = data.home.team.nameAr, size = 54.dp)
                    Text("المضيف", fontSize = 11.sp, color = AppColors.Emerald)
                    Text(
                        text = data.home.team.nameAr,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = AppColors.TextPrimary,
                        textAlign = TextAlign.Center,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = data.home.leagueRank?.let { "المركز #$it" } ?: "—",
                        fontSize = 11.sp,
                        color = AppColors.TextSecondary
                    )
                }

                Column(
                    modifier = Modifier
                        .padding(horizontal = 8.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(AppColors.Canvas)
                        .border(1.dp, AppColors.Border, RoundedCornerShape(12.dp))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = "الأهداف المتوقعة (λ)",
                        fontSize = 10.sp,
                        color = AppColors.TextSecondary
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "${data.poisson.lambdaHome} - ${data.poisson.lambdaAway}",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = AppColors.Emerald
                    )
                }

                Column(
                    modifier = Modifier.weight(1f),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    TeamLogo(logoUrl = data.away.team.logo, teamName = data.away.team.nameAr, size = 54.dp)
                    Text("الضيف", fontSize = 11.sp, color = AppColors.Sky)
                    Text(
                        text = data.away.team.nameAr,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = AppColors.TextPrimary,
                        textAlign = TextAlign.Center,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = data.away.leagueRank?.let { "المركز #$it" } ?: "—",
                        fontSize = 11.sp,
                        color = AppColors.TextSecondary
                    )
                }
            }

            HorizontalDivider(color = AppColors.BorderSubtle)
            Text(
                text = "تنبيه منهجي: التوقعات ناتجة عن نموذج بواسون الإحصائي للبيانات التاريخية الحقيقية وليست مضمونة النتائج.",
                fontSize = 11.sp,
                color = AppColors.TextSecondary,
                lineHeight = 17.sp
            )
        }
    }
}

@Composable
private fun PoissonPredictionsSection(data: PredictionResponse) {
    val p = data.poisson
    val customOdds = remember(data.generatedAt) {
        mutableStateMapOf<String, String>().apply {
            data.odds.comparisons.forEach { row ->
                put(row.marketKey, row.decimalOdds?.toString() ?: "")
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        // 1X2 Probabilities
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "احتمالات نتيجة المباراة (1X2)",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutcomeBox(
                        label = "فوز ${data.home.team.nameAr}",
                        value = "${p.homeWinProb}%",
                        color = AppColors.Emerald,
                        modifier = Modifier.weight(1f)
                    )
                    OutcomeBox(
                        label = "التعادل",
                        value = "${p.drawProb}%",
                        color = AppColors.Amber,
                        modifier = Modifier.weight(1f)
                    )
                    OutcomeBox(
                        label = "فوز ${data.away.team.nameAr}",
                        value = "${p.awayWinProb}%",
                        color = AppColors.Sky,
                        modifier = Modifier.weight(1f)
                    )
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(10.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(AppColors.Canvas)
                ) {
                    if (p.homeWinProb > 0) {
                        Box(
                            modifier = Modifier
                                .weight(p.homeWinProb.toFloat())
                                .fillMaxHeight()
                                .background(AppColors.Emerald)
                        )
                    }
                    if (p.drawProb > 0) {
                        Box(
                            modifier = Modifier
                                .weight(p.drawProb.toFloat())
                                .fillMaxHeight()
                                .background(AppColors.Amber)
                        )
                    }
                    if (p.awayWinProb > 0) {
                        Box(
                            modifier = Modifier
                                .weight(p.awayWinProb.toFloat())
                                .fillMaxHeight()
                                .background(AppColors.Sky)
                        )
                    }
                }
            }
        }

        // Over/Under & BTTS
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "احتمالات الأهداف وكلا الفريقين يسجل",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )
                MarketBarRow("أكثر من 1.5 هدف (Over 1.5)", p.over15Prob, AppColors.Emerald)
                MarketBarRow("أكثر من 2.5 هدف (Over 2.5)", p.over25Prob, AppColors.Emerald)
                MarketBarRow("أقل من 3.5 هدف (Under 3.5)", p.under35Prob, AppColors.Sky)
                MarketBarRow("كلا الفريقين يسجل: نعم (BTTS Yes)", p.bttsYesProb, AppColors.Emerald)
                MarketBarRow("كلا الفريقين يسجل: لا (BTTS No)", p.bttsNoProb, AppColors.TextSecondary)
            }
        }

        // Top 5 Correct Scores
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "أعلى 5 نتائج دقيقة متوقعة",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )
                p.topCorrectScores.forEachIndexed { idx, cs ->
                    if (idx > 0) HorizontalDivider(color = AppColors.BorderSubtle)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(26.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(AppColors.Canvas)
                                    .border(1.dp, AppColors.Border, RoundedCornerShape(8.dp)),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = "${idx + 1}",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = AppColors.TextSecondary
                                )
                            }
                            Text(
                                text = "${cs.homeGoals} - ${cs.awayGoals}",
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                                color = AppColors.TextPrimary
                            )
                            Text(
                                text = when {
                                    cs.homeGoals > cs.awayGoals -> "فوز ${data.home.team.nameAr}"
                                    cs.homeGoals < cs.awayGoals -> "فوز ${data.away.team.nameAr}"
                                    else -> "تعادل"
                                },
                                fontSize = 12.sp,
                                color = AppColors.TextSecondary
                            )
                        }
                        Text(
                            text = "${cs.probability}%",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            color = AppColors.Emerald
                        )
                    }
                }
            }
        }

        // Odds Comparison & Expected Value (EV)
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "مقارنة الكوط وحساب القيمة المتوقعة (EV)",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )
                Text(
                    text = if (data.odds.available)
                        "كوط حي من ${data.odds.provider ?: "المصدر الرسمي"} — يمكنك تعديل الكوط العشري يدوياً"
                    else
                        "الكوط الحي غير متوفر تلقائياً؛ أدخل الكوط العشري يدوياً (مثل 2.10) لحساب القيمة المتوقعة",
                    fontSize = 12.sp,
                    color = AppColors.TextSecondary,
                    lineHeight = 18.sp
                )

                data.odds.comparisons.forEach { baseRow ->
                    HorizontalDivider(color = AppColors.BorderSubtle)
                    val rawStr = customOdds[baseRow.marketKey] ?: ""
                    val dec = rawStr.toDoubleOrNull()?.takeIf { it > 1.0 }
                    val computed = PoissonModel.computeOddsEvRow(
                        baseRow.marketKey,
                        baseRow.label,
                        baseRow.modelProb,
                        dec
                    )

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = computed.label,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = AppColors.TextPrimary
                            )
                            Text(
                                text = "النموذج: ${computed.modelProb}%" +
                                    (computed.impliedProb?.let { " · الضمني: $it%" } ?: ""),
                                fontSize = 11.sp,
                                color = AppColors.TextSecondary
                            )
                            computed.expectedValuePct?.let { ev ->
                                Text(
                                    text = if (ev > 0) "EV: +$ev% (قيمة إيجابية)" else "EV: $ev% (قيمة سلبية)",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (ev > 0) AppColors.Emerald else AppColors.Crimson
                                )
                            }
                        }

                        Spacer(modifier = Modifier.width(8.dp))
                        OutlinedTextField(
                            value = rawStr,
                            onValueChange = { customOdds[baseRow.marketKey] = it },
                            singleLine = true,
                            placeholder = { Text("الكوط", fontSize = 11.sp, color = AppColors.TextMuted) },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = AppColors.Emerald,
                                unfocusedBorderColor = AppColors.Border,
                                focusedContainerColor = AppColors.Canvas,
                                unfocusedContainerColor = AppColors.Canvas,
                                focusedTextColor = AppColors.TextPrimary,
                                unfocusedTextColor = AppColors.TextPrimary
                            ),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.width(96.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun OutcomeBox(
    label: String,
    value: String,
    color: Color,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(AppColors.Canvas)
            .border(1.dp, AppColors.Border, RoundedCornerShape(12.dp))
            .padding(10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            color = color,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            text = value,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            color = AppColors.TextPrimary
        )
    }
}

@Composable
private fun MarketBarRow(label: String, pct: Double, color: Color) {
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(text = label, fontSize = 12.sp, color = AppColors.TextSecondary)
            Text(
                text = "$pct%",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = AppColors.TextPrimary
            )
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(7.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(AppColors.Canvas)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth((pct.toFloat() / 100f).coerceIn(0f, 1f))
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(999.dp))
                    .background(color)
            )
        }
    }
}

@Composable
private fun AdvancedAnalysisSection(data: PredictionResponse) {
    val h = data.home
    val a = data.away
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "مقارنة القوة، الخصوم، والإرهاق بين المباريات",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )

                CompareRow("قوة الهجوم النسبية", "${h.attackStrength}", "${a.attackStrength}")
                CompareRow("معامل الدفاع (الأقل أقوى)", "${h.defenseStrength}", "${a.defenseStrength}")
                CompareRow(
                    "قوة الخصوم",
                    h.opponentQualityScore?.let { "$it ن/م" } ?: "غير متاح",
                    a.opponentQualityScore?.let { "$it ن/م" } ?: "غير متاح"
                )
                CompareRow(
                    "نقاط آخر 5 مباريات",
                    "${h.recentFormPoints} / 15",
                    "${a.recentFormPoints} / 15"
                )
                CompareRow(
                    "الإرهاق والراحة",
                    "${h.congestion.fatigueLabel} (راحة ${h.congestion.daysSinceLastMatch ?: "—"}ي)",
                    "${a.congestion.fatigueLabel} (راحة ${a.congestion.daysSinceLastMatch ?: "—"}ي)"
                )
                CompareRow(
                    "الفاصل بين آخر مباراتين",
                    h.congestion.restDaysBetweenLastTwo?.let { "$it يوم" } ?: "—",
                    a.congestion.restDaysBetweenLastTwo?.let { "$it يوم" } ?: "—"
                )
                CompareRow(
                    "xG / xGA الفعلي",
                    h.avgXG?.let { "$it / ${h.avgXGA ?: "—"}" } ?: "غير متاح",
                    a.avgXG?.let { "$it / ${a.avgXGA ?: "—"}" } ?: "غير متاح"
                )
                CompareRow(
                    "متوسط التسديد (الاستحواذ)",
                    h.avgShots?.let { "$it (${h.avgPossession ?: "—"}%)" } ?: "غير متاح",
                    a.avgShots?.let { "$it (${a.avgPossession ?: "—"}%)" } ?: "غير متاح"
                )
            }
        }

        SplitCard(title = "تفصيل أداء ${h.team.nameAr}", accent = AppColors.Emerald, team = h, isHomeTeam = true)
        SplitCard(title = "تفصيل أداء ${a.team.nameAr}", accent = AppColors.Sky, team = a, isHomeTeam = false)
    }
}

@Composable
private fun CompareRow(label: String, homeVal: String, awayVal: String) {
    HorizontalDivider(color = AppColors.BorderSubtle)
    Column(
        modifier = Modifier.padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(text = label, fontSize = 12.sp, color = AppColors.TextSecondary)
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "المضيف: $homeVal",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = AppColors.Emerald,
                modifier = Modifier.weight(1f)
            )
            Text(
                text = "الضيف: $awayVal",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = AppColors.Sky,
                textAlign = TextAlign.End,
                modifier = Modifier.weight(1f)
            )
        }
    }
}

@Composable
private fun SplitCard(
    title: String,
    accent: Color,
    team: TeamDetailedAnalysis,
    isHomeTeam: Boolean
) {
    Surface(
        color = AppColors.Surface,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, AppColors.Border)
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(text = title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = accent)
            SplitLine("آخر 5 (إجمالي)", team.last5Overall)
            SplitLine("آخر 5 (على أرضه)", team.last5Home)
            SplitLine("آخر 5 (خارج أرضه)", team.last5Away)
            SplitLine(
                if (isHomeTeam) "الموسم (على أرضه)" else "الموسم (خارج أرضه)",
                if (isHomeTeam) team.seasonHome else team.seasonAway
            )
        }
    }
}

@Composable
private fun SplitLine(label: String, split: SplitStats?) {
    HorizontalDivider(color = AppColors.BorderSubtle)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text = label, fontSize = 12.sp, color = AppColors.TextSecondary)
        if (split == null || split.played == 0) {
            Text(text = "لا توجد مباريات", fontSize = 12.sp, color = AppColors.TextMuted)
        } else {
            Text(
                text = "لعب ${split.played} · ف ${split.wins} ت ${split.draws} خ ${split.losses} · له ${split.goalsFor} عليه ${split.goalsAgainst}",
                fontSize = 12.sp,
                color = AppColors.TextPrimary
            )
        }
    }
}

@Composable
private fun Last5AndInjuriesSection(data: PredictionResponse) {
    var teamTab by remember { mutableStateOf(0) }
    val team = if (teamTab == 0) data.home else data.away

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(AppColors.Surface)
                .border(1.dp, AppColors.Border, RoundedCornerShape(12.dp))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            listOf(data.home.team.nameAr, data.away.team.nameAr).forEachIndexed { idx, name ->
                val active = teamTab == idx
                val bg = if (active) {
                    if (idx == 0) AppColors.Emerald else AppColors.Sky
                } else Color.Transparent
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(42.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(bg)
                        .clickable { teamTab = idx },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = name,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (active) Color(0xFF052E16) else AppColors.TextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }

        // Lineup & Formation Card
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "التشكيلة — ${team.team.nameAr}",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = AppColors.TextPrimary
                    )
                    team.lineup?.formation?.let { form ->
                        Text(
                            text = form,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = AppColors.Emerald
                        )
                    }
                }
                val lineup = team.lineup
                if (lineup == null || lineup.starters.isEmpty()) {
                    Text(
                        text = "التشكيلة غير متوفرة حالياً من المصدر المجاني.",
                        fontSize = 12.sp,
                        color = AppColors.TextSecondary
                    )
                } else {
                    Text(
                        text = lineup.source + (lineup.matchDate?.let { " · ${formatDateAr(it)}" } ?: ""),
                        fontSize = 11.sp,
                        color = AppColors.TextSecondary
                    )
                    lineup.starters.forEachIndexed { idx, player ->
                        if (idx > 0) HorizontalDivider(color = AppColors.BorderSubtle)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 3.dp),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = "${player.jersey ?: "—"} · ${player.name}",
                                fontSize = 12.sp,
                                color = AppColors.TextPrimary
                            )
                            Text(
                                text = player.position ?: "",
                                fontSize = 11.sp,
                                color = AppColors.TextSecondary
                            )
                        }
                    }
                }
            }
        }

        // Last 5 matches card
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "آخر 5 مباريات — ${team.team.nameAr}",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )
                if (team.last5Matches.isEmpty()) {
                    Text(
                        text = "لم يتم العثور على مباريات مكتملة في الموسم الحالي.",
                        fontSize = 13.sp,
                        color = AppColors.TextSecondary
                    )
                } else {
                    team.last5Matches.reversed().forEachIndexed { idx, m ->
                        if (idx > 0) HorizontalDivider(color = AppColors.BorderSubtle)
                        MatchRecordRow(m)
                    }
                }
            }
        }

        // Injuries & Suspensions
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "الإصابات والإيقافات — ${team.team.nameAr}",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )
                if (team.injuriesAndSuspensions.isEmpty()) {
                    Text(
                        text = if (team.injuriesFeedAvailable)
                            "لا توجد إصابات أو إيقافات مسجلة حالياً."
                        else
                            "تغذية الإصابات الكاملة غير متوفرة من المصدر المجاني لهذا الدوري (تم فحص البطاقات الحمراء فقط).",
                        fontSize = 12.sp,
                        color = AppColors.TextSecondary,
                        lineHeight = 18.sp
                    )
                } else {
                    team.injuriesAndSuspensions.forEachIndexed { idx, inj ->
                        if (idx > 0) HorizontalDivider(color = AppColors.BorderSubtle)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 4.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = inj.playerName,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = AppColors.TextPrimary
                                )
                                Text(
                                    text = listOfNotNull(inj.position, inj.reason).joinToString(" · ")
                                        .ifBlank { inj.source },
                                    fontSize = 11.sp,
                                    color = AppColors.TextSecondary
                                )
                            }
                            Text(
                                text = inj.status,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = AppColors.Amber
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MatchRecordRow(m: MatchRecord) {
    val (resChar, resColor) = when (m.result) {
        MatchResult.W -> "ف" to AppColors.Emerald
        MatchResult.D -> "ت" to AppColors.Amber
        MatchResult.L -> "خ" to AppColors.Crimson
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(resColor.copy(alpha = 0.16f))
                    .border(1.dp, resColor.copy(alpha = 0.4f), RoundedCornerShape(8.dp)),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = resChar,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = resColor
                )
            }
            TeamLogo(logoUrl = m.opponentLogo, teamName = m.opponentNameAr, size = 32.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = m.opponentNameAr,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = AppColors.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${if (m.isHome) "أرضه" else "خارج"} · ${formatDateAr(m.date)}" +
                        (m.opponentRank?.let { " · #$it" } ?: ""),
                    fontSize = 11.sp,
                    color = AppColors.TextSecondary
                )
            }
        }

        Column(horizontalAlignment = Alignment.End) {
            Text(
                text = "${m.goalsFor} - ${m.goalsAgainst}",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = AppColors.TextPrimary
            )
            Text(
                text = m.shots?.let { "تسديد ${it.toInt()}" } ?: "—",
                fontSize = 11.sp,
                color = AppColors.TextSecondary
            )
        }
    }
}

@Composable
private fun DataQualitySection(data: PredictionResponse) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "درجة موثوقية التحليل",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = AppColors.TextPrimary
                    )
                    Text(
                        text = "${data.dataQuality.score}% · ${data.dataQuality.reliabilityLabel}",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = AppColors.Emerald
                    )
                }

                data.dataQuality.checks.forEach { chk ->
                    HorizontalDivider(color = AppColors.BorderSubtle)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.Top
                    ) {
                        Icon(
                            imageVector = if (chk.available) Icons.Outlined.CheckCircle else Icons.Outlined.ErrorOutline,
                            contentDescription = null,
                            tint = if (chk.available) AppColors.Emerald else AppColors.Amber,
                            modifier = Modifier.size(18.dp)
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = chk.label,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = AppColors.TextPrimary
                            )
                            Text(
                                text = chk.detail,
                                fontSize = 11.sp,
                                color = AppColors.TextSecondary
                            )
                        }
                    }
                }
            }
        }

        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "مصادر البيانات وتواريخ التحديث",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )
                data.sourceRecords.forEachIndexed { idx, src ->
                    if (idx > 0) HorizontalDivider(color = AppColors.BorderSubtle)
                    Column(
                        modifier = Modifier.padding(vertical = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = src.name,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = AppColors.TextPrimary
                            )
                            Text(
                                text = src.status,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = when (src.status) {
                                    "متصل" -> AppColors.Emerald
                                    "جزئي" -> AppColors.Amber
                                    else -> AppColors.TextMuted
                                }
                            )
                        }
                        Text(
                            text = "${src.scope} · تحديث: ${formatDateTimeAr(src.updatedAt)}",
                            fontSize = 11.sp,
                            color = AppColors.TextSecondary
                        )
                    }
                }
            }
        }
    }
}

private fun formatDateAr(iso: String): String {
    return runCatching {
        val instant = Instant.parse(iso)
        val formatter = DateTimeFormatter.ofPattern("d MMM yyyy", Locale("ar"))
            .withZone(ZoneId.systemDefault())
        formatter.format(instant)
    }.getOrDefault(iso.take(10))
}

private fun formatDateTimeAr(iso: String): String {
    return runCatching {
        val instant = Instant.parse(iso)
        val formatter = DateTimeFormatter.ofPattern("d MMM · HH:mm", Locale("ar"))
            .withZone(ZoneId.systemDefault())
        formatter.format(instant)
    }.getOrDefault(iso.take(16))
}
