package com.footballpredictor.ai.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.footballpredictor.ai.ui.components.AppUpdateCard
import com.footballpredictor.ai.model.TeamSummary
import com.footballpredictor.ai.model.UpcomingFixture
import com.footballpredictor.ai.ui.PredictorUiState
import com.footballpredictor.ai.ui.components.TeamLogo
import com.footballpredictor.ai.ui.theme.AppColors
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MatchSelectorScreen(
    state: PredictorUiState,
    onSelectLeague: (String) -> Unit,
    onRetryTeams: () -> Unit,
    onHomeQueryChange: (String) -> Unit,
    onAwayQueryChange: (String) -> Unit,
    onSelectHomeTeam: (String) -> Unit,
    onSelectAwayTeam: (String) -> Unit,
    onSelectFixture: (UpcomingFixture) -> Unit,
    onSwapTeams: () -> Unit,
    onRunPrediction: () -> Unit
) {
    var leagueDropdownOpen by remember { mutableStateOf(false) }
    var activePickerTab by remember { mutableStateOf(0) } // 0 = Home, 1 = Away

    val currentLeague = state.leagues.firstOrNull { it.slug == state.selectedLeague }
    val selectedHome = state.teams.firstOrNull { it.id == state.homeTeamId }
    val selectedAway = state.teams.firstOrNull { it.id == state.awayTeamId }

    val filteredHome = remember(state.teams, state.homeQuery) {
        val q = state.homeQuery.trim().lowercase()
        if (q.isEmpty()) state.teams
        else state.teams.filter {
            it.nameAr.lowercase().contains(q) ||
                it.nameEn.lowercase().contains(q) ||
                it.shortName.lowercase().contains(q)
        }
    }

    val filteredAway = remember(state.teams, state.awayQuery) {
        val q = state.awayQuery.trim().lowercase()
        if (q.isEmpty()) state.teams
        else state.teams.filter {
            it.nameAr.lowercase().contains(q) ||
                it.nameEn.lowercase().contains(q) ||
                it.shortName.lowercase().contains(q)
        }
    }

    val canSubmit = state.homeTeamId.isNotBlank() &&
        state.awayTeamId.isNotBlank() &&
        state.homeTeamId != state.awayTeamId &&
        !state.predictLoading &&
        !state.teamsLoading

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // Header block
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
                    text = "محرك التحليل الإحصائي المباشر",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = AppColors.Emerald
                )
                Text(
                    text = "اختيار المباراة وجمع البيانات التلقائي",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.TextPrimary
                )
                Text(
                    text = "اختر البطولة والفريقين لسحب نتائج آخر 5 مباريات مكتملة وحساب التوقعات بنموذج بواسون.",
                    fontSize = 13.sp,
                    color = AppColors.TextSecondary,
                    lineHeight = 20.sp
                )

                // League Dropdown
                ExposedDropdownMenuBox(
                    expanded = leagueDropdownOpen,
                    onExpandedChange = { leagueDropdownOpen = !leagueDropdownOpen }
                ) {
                    OutlinedTextField(
                        value = currentLeague?.let { "${it.nameAr} — ${it.countryAr}" } ?: "",
                        onValueChange = {},
                        readOnly = true,
                        singleLine = true,
                        label = { Text("البطولة / الدوري", fontSize = 12.sp) },
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Outlined.EmojiEvents,
                                contentDescription = null,
                                tint = AppColors.Emerald
                            )
                        },
                        trailingIcon = {
                            ExposedDropdownMenuDefaults.TrailingIcon(expanded = leagueDropdownOpen)
                        },
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = AppColors.Emerald,
                            unfocusedBorderColor = AppColors.Border,
                            focusedContainerColor = AppColors.Canvas,
                            unfocusedContainerColor = AppColors.Canvas,
                            focusedTextColor = AppColors.TextPrimary,
                            unfocusedTextColor = AppColors.TextPrimary
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .menuAnchor(MenuAnchorType.PrimaryNotEditable)
                            .fillMaxWidth()
                    )

                    ExposedDropdownMenu(
                        expanded = leagueDropdownOpen,
                        onDismissRequest = { leagueDropdownOpen = false },
                        containerColor = AppColors.SurfaceElevated
                    ) {
                        state.leagues.forEach { league ->
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        text = "${league.nameAr} — ${league.countryAr}",
                                        color = AppColors.TextPrimary,
                                        fontSize = 14.sp
                                    )
                                },
                                onClick = {
                                    leagueDropdownOpen = false
                                    onSelectLeague(league.slug)
                                }
                            )
                        }
                    }
                }
            }
        }

        AppUpdateCard()

        // Upcoming Fixtures Quick Pick
        if (!state.teamsLoading && state.upcomingFixtures.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Outlined.CalendarToday,
                        contentDescription = null,
                        tint = AppColors.Emerald,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        text = "مباريات قادمة في الدوري (اختيار سريع)",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = AppColors.TextSecondary
                    )
                }

                LazyRow(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(vertical = 2.dp)
                ) {
                    items(state.upcomingFixtures, key = { it.id }) { fix ->
                        val isSelected =
                            state.homeTeamId == fix.homeTeamId && state.awayTeamId == fix.awayTeamId
                        Surface(
                            onClick = { onSelectFixture(fix) },
                            color = if (isSelected) Color(0x1A10B981) else AppColors.Surface,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(
                                1.dp,
                                if (isSelected) AppColors.Emerald else AppColors.Border
                            ),
                            modifier = Modifier.width(220.dp)
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Text(
                                    text = "${fix.homeTeamName} ضد ${fix.awayTeamName}",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = AppColors.TextPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = formatShortDateAr(fix.date),
                                    fontSize = 11.sp,
                                    color = AppColors.TextSecondary
                                )
                            }
                        }
                    }
                }
            }
        }

        // Selected Matchup Summary + Swap
        Surface(
            color = AppColors.Surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, AppColors.Border)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    TeamLogo(
                        logoUrl = selectedHome?.logo,
                        teamName = selectedHome?.nameAr ?: "المضيف",
                        size = 40.dp
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text("المضيف", fontSize = 11.sp, color = AppColors.Emerald)
                        Text(
                            text = selectedHome?.nameAr ?: "اختر المضيف",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            color = AppColors.TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                IconButton(
                    onClick = onSwapTeams,
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(AppColors.Canvas)
                        .border(1.dp, AppColors.Border, RoundedCornerShape(10.dp))
                ) {
                    Icon(
                        imageVector = Icons.Outlined.SwapHoriz,
                        contentDescription = "تبديل المضيف والضيف",
                        tint = AppColors.TextPrimary
                    )
                }

                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.End
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        horizontalAlignment = Alignment.End
                    ) {
                        Text("الضيف", fontSize = 11.sp, color = AppColors.Sky)
                        Text(
                            text = selectedAway?.nameAr ?: "اختر الضيف",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            color = AppColors.TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(modifier = Modifier.width(10.dp))
                    TeamLogo(
                        logoUrl = selectedAway?.logo,
                        teamName = selectedAway?.nameAr ?: "الضيف",
                        size = 40.dp
                    )
                }
            }
        }

        // Error state
        if (state.teamsError != null) {
            Surface(
                color = AppColors.CrimsonBg,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, AppColors.Crimson.copy(alpha = 0.5f))
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "تعذر تحميل قائمة الفرق",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = AppColors.Crimson
                        )
                        Text(
                            text = state.teamsError,
                            fontSize = 12.sp,
                            color = AppColors.TextPrimary
                        )
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    OutlinedButton(onClick = onRetryTeams) {
                        Text("إعادة المحاولة", fontSize = 12.sp, color = AppColors.TextPrimary)
                    }
                }
            }
        }

        // Loading state for teams
        if (state.teamsLoading) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(180.dp),
                contentAlignment = Alignment.Center
            ) {
                CircularProgressIndicator(color = AppColors.Emerald)
            }
        } else if (state.teamsError == null) {
            // Segmented Home / Away Team Picker
            Surface(
                color = AppColors.Surface,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, AppColors.Border)
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(AppColors.Canvas)
                            .border(1.dp, AppColors.Border, RoundedCornerShape(12.dp))
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        PickerTabButton(
                            title = "اختيار المضيف",
                            selected = activePickerTab == 0,
                            accent = AppColors.Emerald,
                            onClick = { activePickerTab = 0 },
                            modifier = Modifier.weight(1f)
                        )
                        PickerTabButton(
                            title = "اختيار الضيف",
                            selected = activePickerTab == 1,
                            accent = AppColors.Sky,
                            onClick = { activePickerTab = 1 },
                            modifier = Modifier.weight(1f)
                        )
                    }

                    val query = if (activePickerTab == 0) state.homeQuery else state.awayQuery
                    val teamsList = if (activePickerTab == 0) filteredHome else filteredAway
                    val selectedId = if (activePickerTab == 0) state.homeTeamId else state.awayTeamId
                    val otherId = if (activePickerTab == 0) state.awayTeamId else state.homeTeamId
                    val accent = if (activePickerTab == 0) AppColors.Emerald else AppColors.Sky

                    OutlinedTextField(
                        value = query,
                        onValueChange = {
                            if (activePickerTab == 0) onHomeQueryChange(it) else onAwayQueryChange(it)
                        },
                        singleLine = true,
                        placeholder = {
                            Text(
                                text = "ابحث بالعربية أو الإنجليزية...",
                                fontSize = 13.sp,
                                color = AppColors.TextMuted
                            )
                        },
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Outlined.Search,
                                contentDescription = null,
                                tint = AppColors.TextSecondary
                            )
                        },
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = accent,
                            unfocusedBorderColor = AppColors.Border,
                            focusedContainerColor = AppColors.Canvas,
                            unfocusedContainerColor = AppColors.Canvas,
                            focusedTextColor = AppColors.TextPrimary,
                            unfocusedTextColor = AppColors.TextPrimary
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    )

                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 120.dp, max = 280.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        if (teamsList.isEmpty()) {
                            item {
                                Text(
                                    text = "لا توجد فرق مطابقة للبحث",
                                    fontSize = 13.sp,
                                    color = AppColors.TextSecondary,
                                    modifier = Modifier.padding(vertical = 20.dp)
                                )
                            }
                        } else {
                            items(teamsList, key = { it.id }) { team ->
                                TeamPickerRow(
                                    team = team,
                                    isSelected = team.id == selectedId,
                                    isDisabled = team.id == otherId,
                                    accent = accent,
                                    onClick = {
                                        if (activePickerTab == 0) onSelectHomeTeam(team.id)
                                        else onSelectAwayTeam(team.id)
                                    }
                                )
                            }
                        }
                    }
                }
            }
        }

        // Prediction Error Banner
        if (state.predictError != null) {
            Surface(
                color = AppColors.CrimsonBg,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, AppColors.Crimson.copy(alpha = 0.5f))
            ) {
                Column(modifier = Modifier.padding(14.dp)) {
                    Text(
                        text = "تعذر إتمام التحليل",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = AppColors.Crimson
                    )
                    Text(
                        text = state.predictError,
                        fontSize = 12.sp,
                        color = AppColors.TextPrimary,
                        modifier = Modifier.padding(top = 4.dp)
                    )
                }
            }
        }

        // Primary Action Button
        Button(
            onClick = onRunPrediction,
            enabled = canSubmit,
            colors = ButtonDefaults.buttonColors(
                containerColor = AppColors.Emerald,
                contentColor = Color(0xFF052E16),
                disabledContainerColor = AppColors.Border,
                disabledContentColor = AppColors.TextMuted
            ),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
        ) {
            if (state.predictLoading) {
                CircularProgressIndicator(
                    color = Color(0xFF052E16),
                    strokeWidth = 2.5.dp,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(modifier = Modifier.width(10.dp))
                Text(
                    text = "جاري جمع البيانات وحساب بواسون...",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold
                )
            } else {
                Text(
                    text = "تشغيل التحليل والتوقع",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        HorizontalDivider(color = AppColors.BorderSubtle)
        Text(
            text = "التوقعات احتمالية مبنية على نموذج بواسون والبيانات التاريخية وليست مضمونة.",
            fontSize = 11.sp,
            color = AppColors.TextMuted
        )
        Spacer(modifier = Modifier.height(12.dp))
    }
}

@Composable
private fun PickerTabButton(
    title: String,
    selected: Boolean,
    accent: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .height(44.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) accent else Color.Transparent)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = title,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            color = if (selected) Color(0xFF052E16) else AppColors.TextSecondary
        )
    }
}

@Composable
private fun TeamPickerRow(
    team: TeamSummary,
    isSelected: Boolean,
    isDisabled: Boolean,
    accent: Color,
    onClick: () -> Unit
) {
    val bg = when {
        isSelected -> accent.copy(alpha = 0.14f)
        else -> AppColors.Canvas.copy(alpha = 0.7f)
    }
    val borderColor = when {
        isSelected -> accent.copy(alpha = 0.75f)
        else -> AppColors.Border
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .border(1.dp, borderColor, RoundedCornerShape(12.dp))
            .clickable(enabled = !isDisabled, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            TeamLogo(logoUrl = team.logo, teamName = team.nameAr, size = 32.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = team.nameAr,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (isDisabled) AppColors.TextMuted else AppColors.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (team.nameAr != team.nameEn) {
                    Text(
                        text = team.nameEn,
                        fontSize = 11.sp,
                        color = AppColors.TextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }

        val statusText = when {
            isSelected -> "مختار"
            isDisabled -> "مختار بالطرف الآخر"
            else -> ""
        }
        if (statusText.isNotEmpty()) {
            Text(
                text = statusText,
                fontSize = 11.sp,
                color = if (isSelected) accent else AppColors.TextMuted
            )
        }
    }
}

private fun formatShortDateAr(iso: String): String {
    return runCatching {
        val instant = Instant.parse(iso)
        val formatter = DateTimeFormatter.ofPattern("d MMM · HH:mm", Locale("ar"))
            .withZone(ZoneId.systemDefault())
        formatter.format(instant)
    }.getOrDefault(iso.take(10))
}
