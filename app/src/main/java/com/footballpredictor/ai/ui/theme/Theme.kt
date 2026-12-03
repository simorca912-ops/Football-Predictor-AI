package com.footballpredictor.ai.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object AppColors {
    val Canvas = Color(0xFF090D16)
    val Surface = Color(0xFF111827)
    val SurfaceElevated = Color(0xFF151E2E)
    val Border = Color(0xFF1E293B)
    val BorderSubtle = Color(0xFF1A2234)
    val TextPrimary = Color(0xFFF1F5F9)
    val TextSecondary = Color(0xFF94A3B8)
    val TextMuted = Color(0xFF64748B)
    val Emerald = Color(0xFF34D399)
    val EmeraldStrong = Color(0xFF10B981)
    val Sky = Color(0xFF38BDF8)
    val Amber = Color(0xFFFBBF24)
    val AmberBg = Color(0x3378350F)
    val Crimson = Color(0xFFF87171)
    val CrimsonBg = Color(0x337F1D1D)
}

private val DarkScheme = darkColorScheme(
    primary = AppColors.Emerald,
    onPrimary = Color(0xFF052E16),
    secondary = AppColors.Sky,
    onSecondary = Color(0xFF082F49),
    tertiary = AppColors.Amber,
    background = AppColors.Canvas,
    onBackground = AppColors.TextPrimary,
    surface = AppColors.Surface,
    onSurface = AppColors.TextPrimary,
    surfaceVariant = AppColors.SurfaceElevated,
    onSurfaceVariant = AppColors.TextSecondary,
    outline = AppColors.Border,
    error = AppColors.Crimson
)

@Composable
fun FootballPredictorTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DarkScheme,
        content = content
    )
}
