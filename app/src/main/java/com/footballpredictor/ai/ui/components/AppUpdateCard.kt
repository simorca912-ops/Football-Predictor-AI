package com.footballpredictor.ai.ui.components

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.footballpredictor.ai.BuildConfig
import com.footballpredictor.ai.ui.theme.AppColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

private data class AppRelease(val version: String, val apkUrl: String?)

private suspend fun fetchLatestAppRelease(): AppRelease? = withContext(Dispatchers.IO) {
    val connection = (URL("https://api.github.com/repos/simorca912-ops/Football-Predictor-AI/releases/latest")
        .openConnection() as HttpURLConnection)
    try {
        connection.requestMethod = "GET"
        connection.connectTimeout = 8000
        connection.readTimeout = 8000
        connection.setRequestProperty("Accept", "application/vnd.github+json")
        connection.setRequestProperty("User-Agent", "Football-Predictor-AI-Android")
        if (connection.responseCode == HttpURLConnection.HTTP_NOT_FOUND) return@withContext null
        if (connection.responseCode !in 200..299) {
            throw IllegalStateException("HTTP ${connection.responseCode}")
        }
        val body = connection.inputStream.bufferedReader().use { it.readText() }
        val json = JSONObject(body)
        val assets = json.optJSONArray("assets")
        var apkUrl: String? = null
        if (assets != null) {
            for (index in 0 until assets.length()) {
                val asset = assets.optJSONObject(index) ?: continue
                val name = asset.optString("name")
                if (name.endsWith(".apk", ignoreCase = true)) {
                    apkUrl = asset.optString("browser_download_url").takeIf { it.startsWith("https://") }
                    break
                }
            }
        }
        AppRelease(json.optString("tag_name").removePrefix("v"), apkUrl)
    } finally {
        connection.disconnect()
    }
}

private fun compareAppVersions(left: String, right: String): Int {
    val a = left.trim().removePrefix("v").split(Regex("[^0-9]+")).mapNotNull { it.toIntOrNull() }
    val b = right.trim().removePrefix("v").split(Regex("[^0-9]+")).mapNotNull { it.toIntOrNull() }
    for (index in 0 until maxOf(a.size, b.size)) {
        val av = a.getOrElse(index) { 0 }
        val bv = b.getOrElse(index) { 0 }
        if (av != bv) return av.compareTo(bv)
    }
    return 0
}

@Composable
fun AppUpdateCard() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val currentVersion = BuildConfig.VERSION_NAME
    var checking by remember { mutableStateOf(true) }
    var message by remember { mutableStateOf("كنتحقق من وجود تحديث جديد...") }
    var updateUrl by remember { mutableStateOf<String?>(null) }
    var checked by remember { mutableStateOf(false) }

    fun checkForUpdates() {
        if (checking) return
        checking = true
        message = "كنتحقق من وجود تحديث جديد..."
        updateUrl = null
        scope.launch {
            try {
                val release = fetchLatestAppRelease()
                message = when {
                    release == null -> "مازال ما تنشرات حتى نسخة تحديث."
                    compareAppVersions(release.version, currentVersion) <= 0 ->
                        "التطبيق محدّث. ما كاين حتى تحديث جديد."
                    release.apkUrl == null ->
                        "كاين إصدار جديد (${release.version}) ولكن ملف APK مازال ما ترفعش."
                    else -> {
                        updateUrl = release.apkUrl
                        "تحديث جديد متوفر: الإصدار ${release.version}"
                    }
                }
            } catch (_: Exception) {
                message = "تعذر التحقق من التحديث. تأكد من الإنترنت وحاول مرة أخرى."
            } finally {
                checked = true
                checking = false
            }
        }
    }

    LaunchedEffect(Unit) {
        checking = false
        checkForUpdates()
    }

    Surface(
        color = AppColors.Surface,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, AppColors.Border),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp)
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("تحديث التطبيق", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = AppColors.TextPrimary)
                Text("الإصدار الحالي: $currentVersion", fontSize = 11.sp, color = AppColors.TextSecondary)
            }
            Text(message, fontSize = 12.sp, color = AppColors.TextSecondary, lineHeight = 18.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { checkForUpdates() },
                    enabled = !checking,
                    colors = ButtonDefaults.buttonColors(containerColor = AppColors.Emerald),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text(if (checking) "جاري التحقق..." else if (checked) "إعادة التحقق" else "التحقق من التحديث", fontSize = 12.sp)
                }
                if (updateUrl != null) {
                    Button(
                        onClick = {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(updateUrl))
                            context.startActivity(intent)
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = AppColors.Emerald),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("تحميل التحديث", fontSize = 12.sp)
                    }
                }
            }
        }
    }
}
