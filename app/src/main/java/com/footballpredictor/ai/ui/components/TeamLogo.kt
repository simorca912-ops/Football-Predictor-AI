package com.footballpredictor.ai.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.footballpredictor.ai.ui.theme.AppColors

@Composable
fun TeamLogo(
    logoUrl: String?,
    teamName: String,
    size: Dp = 40.dp
) {
    var failed by remember(logoUrl) { mutableStateOf(false) }

    Box(
        modifier = Modifier
            .size(size)
            .clip(RoundedCornerShape(12.dp))
            .background(AppColors.Canvas)
            .border(1.dp, AppColors.Border, RoundedCornerShape(12.dp))
            .padding(5.dp),
        contentAlignment = Alignment.Center
    ) {
        if (logoUrl.isNullOrBlank() || failed) {
            Icon(
                imageVector = Icons.Outlined.Shield,
                contentDescription = teamName,
                tint = AppColors.Emerald,
                modifier = Modifier.size(size * 0.55f)
            )
        } else {
            AsyncImage(
                model = logoUrl,
                contentDescription = "شعار $teamName",
                contentScale = ContentScale.Fit,
                onError = { failed = true },
                modifier = Modifier.fillMaxSize()
            )
        }
    }
}
