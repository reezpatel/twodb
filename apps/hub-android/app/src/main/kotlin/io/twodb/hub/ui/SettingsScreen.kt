package io.twodb.hub.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import io.twodb.hub.BuildConfig
import io.twodb.hub.HubApp
import io.twodb.hub.ReleasesClient
import io.twodb.kit.*
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(app: HubApp, onGoApps: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val toasts = LocalToasts.current

    var repo by remember { mutableStateOf(app.store.settings.repo) }
    var token by remember { mutableStateOf(app.store.settings.githubToken().orEmpty()) }
    var cacheBytes by remember { mutableStateOf(app.store.installer.cacheSizeBytes()) }
    val canInstall = app.store.installer.canInstall()

    Column(Modifier.fillMaxSize().background(look.paper)) {
        Head("Settings", about = "TwoDB Hub v${BuildConfig.VERSION_NAME}")

        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Section(
                title = "APK Releases Source",
                text = "GitHub repository used to discover and download TwoDB APK releases.",
            ) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(look.level3)
                        .border(1.dp, look.outline, RoundedCornerShape(14.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Field(
                        value = repo,
                        onValue = { repo = it },
                        label = "GitHub repository (owner/name)",
                        placeholder = ReleasesClient.DEFAULT_REPO,
                        showLabel = true,
                        action = ImeAction.Next,
                    )
                    Field(
                        value = token,
                        onValue = { token = it },
                        label = "GitHub token (optional)",
                        placeholder = "ghp_… (only if rate-limited or private)",
                        showLabel = true,
                        action = ImeAction.Done,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(
                            text = "Save & Refresh",
                            onClick = {
                                app.store.settings.repo = repo
                                app.store.settings.setGithubToken(token.ifBlank { null })
                                scope.launch {
                                    app.store.refreshReleases(force = true)
                                    toasts.say("Releases refreshed")
                                    onGoApps()
                                }
                            },
                        )
                        if (repo != ReleasesClient.DEFAULT_REPO) {
                            TextButton(
                                text = "Reset default",
                                onClick = { repo = ReleasesClient.DEFAULT_REPO },
                                kind = Kind.Ghost,
                            )
                        }
                    }
                }
            }

            Section(
                title = "App Installer",
                text = "Android requires permission once so TwoDB Hub can install and update APKs.",
            ) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(look.level3)
                        .border(1.dp, look.outline, RoundedCornerShape(14.dp))
                        .padding(vertical = 4.dp),
                ) {
                    OpenRow(
                        title = "Install unknown apps",
                        text = if (canInstall) "Allowed — Hub can install and update APKs" else "Tap to allow TwoDB Hub to install APKs",
                        onOpen = {
                            try {
                                context.startActivity(app.store.installer.unknownSourcesSettingsIntent())
                            } catch (_: Exception) {
                                toasts.say("Open Android Settings to grant install permission.")
                            }
                        },
                        actions = {
                            Tag(if (canInstall) "Allowed" else "Needed", strong = !canInstall)
                        },
                    )
                    HorizontalDivider(color = look.outline)
                    OpenRow(
                        title = "Clear downloaded APKs",
                        text = if (cacheBytes > 0L) "${formatBytes(cacheBytes)} cached" else "Cache is empty",
                        onOpen = {
                            val freed = app.store.installer.cleanCache()
                            cacheBytes = app.store.installer.cacheSizeBytes()
                            toasts.say(if (freed > 0L) "Freed ${formatBytes(freed)}" else "Nothing to clear")
                        },
                    )
                }
            }

            Section(title = "About") {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(look.level3)
                        .border(1.dp, look.outline, RoundedCornerShape(14.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text("TwoDB Hub", style = MaterialTheme.typography.titleSmall)
                    Text("Version ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})", color = look.muted, fontFamily = Mono, style = MaterialTheme.typography.bodySmall)
                    Text("Package ${BuildConfig.APPLICATION_ID}", color = look.muted, fontFamily = Mono, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}
