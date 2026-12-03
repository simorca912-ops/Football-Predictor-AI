package com.footballpredictor.ai

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Analytics
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ListAlt
import androidx.compose.material.icons.outlined.SportsSoccer
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.footballpredictor.ai.ui.PredictorViewModel
import com.footballpredictor.ai.ui.screens.MatchSelectorScreen
import com.footballpredictor.ai.ui.screens.PredictionResultsScreen
import com.footballpredictor.ai.ui.theme.AppColors
import com.footballpredictor.ai.ui.theme.FootballPredictorTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            FootballPredictorTheme {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    FootballPredictorApp()
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FootballPredictorApp(viewModel: PredictorViewModel = viewModel()) {
    val state by viewModel.uiState.collectAsState()
    var resultsTab by remember { mutableIntStateOf(0) }
    val prediction = state.prediction

    Scaffold(
        containerColor = AppColors.Canvas,
        topBar = {
            Box {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = AppColors.Canvas,
                        titleContentColor = AppColors.TextPrimary
                    ),
                    title = {
                        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                            Text(
                                text = "FOOTBALL PREDICTOR AI",
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1
                            )
                        }
                    },
                    actions = {
                        if (prediction != null) {
                            Button(
                                onClick = {
                                    resultsTab = 0
                                    viewModel.clearPrediction()
                                },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = AppColors.Emerald,
                                    contentColor = Color(0xFF052E16)
                                ),
                                shape = RoundedCornerShape(10.dp),
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                                modifier = Modifier
                                    .padding(end = 12.dp)
                                    .height(38.dp)
                            ) {
                                Text(
                                    text = "تحليل جديد",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                )
                HorizontalDivider(
                    color = AppColors.Border,
                    modifier = Modifier.align(Alignment.BottomCenter)
                )
            }
        },
        bottomBar = {
            if (prediction != null) {
                NavigationBar(
                    containerColor = AppColors.Canvas,
                    tonalElevation = 0.dp
                ) {
                    val items = listOf(
                        Triple(0, "التوقعات", Icons.Outlined.SportsSoccer),
                        Triple(1, "التحليل", Icons.Outlined.Analytics),
                        Triple(2, "آخر 5", Icons.Outlined.ListAlt),
                        Triple(3, "الجودة", Icons.Outlined.CheckCircle)
                    )
                    items.forEach { (idx, label, icon) ->
                        NavigationBarItem(
                            selected = resultsTab == idx,
                            onClick = { resultsTab = idx },
                            icon = { Icon(icon, contentDescription = label) },
                            label = { Text(label, fontSize = 11.sp) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = AppColors.Emerald,
                                selectedTextColor = AppColors.Emerald,
                                indicatorColor = AppColors.Emerald.copy(alpha = 0.14f),
                                unselectedIconColor = AppColors.TextSecondary,
                                unselectedTextColor = AppColors.TextSecondary
                            )
                        )
                    }
                }
            }
        }
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(AppColors.Canvas)
                .padding(innerPadding)
        ) {
            if (prediction == null) {
                MatchSelectorScreen(
                    state = state,
                    onSelectLeague = viewModel::selectLeague,
                    onRetryTeams = viewModel::retryLoadTeams,
                    onHomeQueryChange = viewModel::updateHomeQuery,
                    onAwayQueryChange = viewModel::updateAwayQuery,
                    onSelectHomeTeam = viewModel::selectHomeTeam,
                    onSelectAwayTeam = viewModel::selectAwayTeam,
                    onSelectFixture = viewModel::selectFixture,
                    onSwapTeams = viewModel::swapTeams,
                    onRunPrediction = {
                        resultsTab = 0
                        viewModel.runPrediction()
                    }
                )
            } else {
                PredictionResultsScreen(
                    data = prediction,
                    selectedTab = resultsTab,
                    onSelectTab = { resultsTab = it }
                )
            }
        }
    }
}
