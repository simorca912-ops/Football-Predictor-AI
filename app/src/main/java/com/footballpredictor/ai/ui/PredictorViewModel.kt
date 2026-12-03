package com.footballpredictor.ai.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.footballpredictor.ai.data.ArabicNames
import com.footballpredictor.ai.data.EspnFootballRepository
import com.footballpredictor.ai.model.LeagueInfo
import com.footballpredictor.ai.model.PredictionResponse
import com.footballpredictor.ai.model.TeamSummary
import com.footballpredictor.ai.model.UpcomingFixture
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class PredictorUiState(
    val leagues: List<LeagueInfo> = ArabicNames.supportedLeagues,
    val selectedLeague: String = "eng.1",
    val teams: List<TeamSummary> = emptyList(),
    val upcomingFixtures: List<UpcomingFixture> = emptyList(),
    val teamsLoading: Boolean = true,
    val teamsError: String? = null,
    val homeTeamId: String = "",
    val awayTeamId: String = "",
    val homeQuery: String = "",
    val awayQuery: String = "",
    val prediction: PredictionResponse? = null,
    val predictLoading: Boolean = false,
    val predictError: String? = null
)

class PredictorViewModel(
    private val repository: EspnFootballRepository = EspnFootballRepository()
) : ViewModel() {

    private val _uiState = MutableStateFlow(PredictorUiState())
    val uiState: StateFlow<PredictorUiState> = _uiState.asStateFlow()

    init {
        loadLeagueTeams("eng.1")
    }

    fun selectLeague(slug: String) {
        _uiState.update {
            it.copy(
                selectedLeague = slug,
                homeQuery = "",
                awayQuery = "",
                prediction = null,
                predictError = null
            )
        }
        loadLeagueTeams(slug)
    }

    fun retryLoadTeams() {
        loadLeagueTeams(_uiState.value.selectedLeague)
    }

    private fun loadLeagueTeams(slug: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(teamsLoading = true, teamsError = null) }
            try {
                val res = repository.getLeagueTeamsAndFixtures(slug)
                val firstFixture = res.upcomingFixtures.firstOrNull()
                val defaultHome = firstFixture?.homeTeamId
                    ?: res.teams.getOrNull(0)?.id.orEmpty()
                val defaultAway = firstFixture?.awayTeamId
                    ?: res.teams.getOrNull(1)?.id.orEmpty()

                _uiState.update {
                    it.copy(
                        teams = res.teams,
                        upcomingFixtures = res.upcomingFixtures,
                        homeTeamId = defaultHome,
                        awayTeamId = defaultAway,
                        teamsLoading = false
                    )
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        teams = emptyList(),
                        upcomingFixtures = emptyList(),
                        teamsLoading = false,
                        teamsError = e.message ?: "تعذر الاتصال بمصدر البيانات"
                    )
                }
            }
        }
    }

    fun updateHomeQuery(q: String) {
        _uiState.update { it.copy(homeQuery = q) }
    }

    fun updateAwayQuery(q: String) {
        _uiState.update { it.copy(awayQuery = q) }
    }

    fun selectHomeTeam(id: String) {
        _uiState.update { it.copy(homeTeamId = id) }
    }

    fun selectAwayTeam(id: String) {
        _uiState.update { it.copy(awayTeamId = id) }
    }

    fun selectFixture(fixture: UpcomingFixture) {
        _uiState.update {
            it.copy(
                homeTeamId = fixture.homeTeamId,
                awayTeamId = fixture.awayTeamId
            )
        }
    }

    fun swapTeams() {
        _uiState.update {
            it.copy(
                homeTeamId = it.awayTeamId,
                awayTeamId = it.homeTeamId
            )
        }
    }

    fun clearPrediction() {
        _uiState.update { it.copy(prediction = null, predictError = null) }
    }

    fun runPrediction() {
        val state = _uiState.value
        if (state.homeTeamId.isBlank() || state.awayTeamId.isBlank() || state.homeTeamId == state.awayTeamId) {
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(predictLoading = true, predictError = null) }
            try {
                val result = repository.analyzeMatchPrediction(
                    slug = state.selectedLeague,
                    homeId = state.homeTeamId,
                    awayId = state.awayTeamId
                )
                _uiState.update { it.copy(prediction = result, predictLoading = false) }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        predictLoading = false,
                        predictError = e.message ?: "حدث خطأ في الشبكة أثناء إجراء التحليل"
                    )
                }
            }
        }
    }
}
