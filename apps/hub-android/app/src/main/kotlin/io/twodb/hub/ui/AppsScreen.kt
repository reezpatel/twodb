package io.twodb.hub.ui

import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.graphics.drawable.toBitmap
import io.twodb.hub.*
import io.twodb.kit.*
import kotlinx.coroutines.launch

@Composable
fun AppsScreen(app: HubApp, onGoAccount: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val toasts = LocalToasts.current

    val session by app.kit.session.collectAsState()
    val profiles by app.store.profiles.collectAsState()
    val names by app.kit.names.collectAsState()
    val releasesState by app.store.releases.collectAsState()
    val installStates by app.store.installer.states.collectAsState()

    var selectedEntry by remember { mutableStateOf<AppEntry?>(null) }

    val updatesAvailable = remember(releasesState.entries) { releasesState.entries.filter { it.hasUpdate } }
    val token = remember { app.store.settings.githubToken() }

    Column(Modifier.fillMaxSize().background(look.paper)) {
        Head(
            title = "TwoDB Hub",
            about = when (val s = session) {
                is Session.In -> {
                    val me = profiles[s.workspace.home.id]
                    val ws = me?.workspace_name ?: names[s.workspace.home.id] ?: s.workspace.home.server.substringAfter("://")
                    "${me?.name ?: "Signed in"} · $ws"
                }
                else -> "Apps & APK Releases"
            },
            actions = {
                IconButton(
                    label = "Refresh releases",
                    icon = Icons.RefreshCw,
                    enabled = !releasesState.loading,
                    onClick = { scope.launch { app.store.refreshReleases(force = true) } },
                )
            },
        )

        if (releasesState.loading) {
            LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp), color = look.ionDeep, trackColor = look.level3)
        }

        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Account prompt card when not signed in yet.
            if (session !is Session.In && session !is Session.Opening) {
                item("sign-in-banner") {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(look.level3)
                            .border(1.dp, look.ionDeep.copy(alpha = 0.5f), RoundedCornerShape(12.dp))
                            .clickable { onGoAccount() }
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Lock, null, Modifier.size(22.dp), tint = look.ionDeep)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("Sign in to app.twodb.io", style = MaterialTheme.typography.titleSmall)
                            Text(
                                "Sign in once in Hub to share your login with all TwoDB apps.",
                                color = look.muted,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        TextButton("Sign in", onGoAccount, kind = Kind.Primary)
                    }
                }
            }

            // Error banner if GitHub fetch failed.
            releasesState.error?.let { err ->
                item("releases-error") {
                    Banner(
                        text = err,
                        icon = Icons.CircleAlert,
                        danger = true,
                        action = "Retry" to { scope.launch { app.store.refreshReleases(force = true) } },
                    )
                }
            }

            // Updates summary banner.
            if (updatesAvailable.isNotEmpty()) {
                item("updates-banner") {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(look.ionDeep.copy(alpha = 0.14f))
                            .border(1.dp, look.ionDeep.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.ArrowUp, null, Modifier.size(18.dp), tint = look.ionDeep)
                        Text(
                            "${updatesAvailable.size} ${if (updatesAvailable.size == 1) "update" else "updates"} ready",
                            Modifier.weight(1f),
                            style = MaterialTheme.typography.titleSmall,
                        )
                        TextButton(
                            text = "Update next",
                            onClick = {
                                val next = updatesAvailable.firstOrNull { installStates[it.info.slug] == null || installStates[it.info.slug] is InstallState.Idle }
                                    ?: updatesAvailable.first()
                                next.latest?.let { app.store.installer.install(it, token) }
                            },
                            kind = Kind.Primary,
                        )
                    }
                }
            }

            items(releasesState.entries, key = { it.info.slug }) { entry ->
                val state = installStates[entry.info.slug] ?: InstallState.Idle
                AppCard(
                    entry = entry,
                    installState = state,
                    onInstallLatest = { rel -> app.store.installer.install(rel, token) },
                    onCancelInstall = { app.store.installer.cancel(entry.info.slug) },
                    onOpenPermissionSettings = {
                        try {
                            context.startActivity(app.store.installer.unknownSourcesSettingsIntent())
                        } catch (_: Exception) {
                            toasts.say("Open Android Settings to allow installing unknown apps for TwoDB Hub.")
                        }
                    },
                    onOpenApp = {
                        val intent = Catalog.launchIntent(context, entry.info.packageName)
                        if (intent != null) context.startActivity(intent)
                        else toasts.say("Could not launch ${entry.info.name}.")
                    },
                    onShowVersions = { selectedEntry = entry },
                    onDismissState = { app.store.installer.clearStatus(entry.info.slug) },
                )
            }

            if (releasesState.fetchedAt > 0L) {
                item("footer") {
                    Text(
                        "Source: github.com/${app.store.settings.repo}",
                        Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 12.dp),
                        color = look.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }
    }

    selectedEntry?.let { entry ->
        val fresh = releasesState.entries.firstOrNull { it.info.slug == entry.info.slug } ?: entry
        VersionsDialog(
            entry = fresh,
            installState = installStates[fresh.info.slug] ?: InstallState.Idle,
            onInstall = { rel ->
                app.store.installer.install(rel, token)
                selectedEntry = null
            },
            onClose = { selectedEntry = null },
        )
    }
}

@Composable
private fun AppCard(
    entry: AppEntry,
    installState: InstallState,
    onInstallLatest: (ApkRelease) -> Unit,
    onCancelInstall: () -> Unit,
    onOpenPermissionSettings: () -> Unit,
    onOpenApp: () -> Unit,
    onShowVersions: () -> Unit,
    onDismissState: () -> Unit,
) {
    val iconBitmap = remember(entry.installed?.icon) {
        entry.installed?.icon?.let { runCatching { it.toBitmap(96, 96).asImageBitmap() }.getOrNull() }
    }
    val isSelf = entry.info.packageName == BuildConfig.APPLICATION_ID

    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(look.level3)
            .border(1.dp, if (entry.hasUpdate) look.ionDeep.copy(alpha = 0.55f) else look.outline, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (iconBitmap != null) {
                Image(iconBitmap, null, Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)))
            } else {
                Avatar(entry.info.name, null, size = 44.dp, square = true)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(entry.info.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    when {
                        entry.hasUpdate -> Tag("Update", strong = true)
                        entry.installed != null && entry.latest != null -> Tag("Installed")
                        entry.installed != null -> Tag("Installed")
                    }
                }
                Text(entry.info.summary, color = look.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val versionLine = buildString {
                    if (entry.installed != null) {
                        append("Installed v${entry.installed.versionName}")
                        if (entry.latest != null) append("  ·  Latest v${entry.latest!!.version}")
                    } else if (entry.latest != null) {
                        append("Latest v${entry.latest!!.version} (${formatBytes(entry.latest!!.sizeBytes)})")
                    } else {
                        append("No APK release published yet")
                    }
                }
                Text(versionLine, color = look.muted, fontFamily = Mono, style = MaterialTheme.typography.labelSmall)
            }
        }

        // Active install / download status area.
        when (installState) {
            is InstallState.Downloading -> {
                val fraction = if (installState.total > 0) (installState.downloaded.toFloat() / installState.total.toFloat()).coerceIn(0f, 1f) else -1f
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "Downloading v${installState.release.version} · ${formatBytes(installState.downloaded)}" +
                                if (installState.total > 0) " / ${formatBytes(installState.total)}" else "",
                            style = MaterialTheme.typography.bodySmall,
                            color = look.muted,
                        )
                        TextButton("Cancel", onCancelInstall, kind = Kind.Ghost)
                    }
                    if (fraction >= 0f) {
                        LinearProgressIndicator({ fraction }, Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)), color = look.ionDeep, trackColor = look.level4)
                    } else {
                        LinearProgressIndicator(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)), color = look.ionDeep, trackColor = look.level4)
                    }
                }
            }
            is InstallState.Preparing -> {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(16.dp), look.ionDeep, strokeWidth = 2.dp)
                    Text("Preparing v${installState.release.version}…", color = look.muted, style = MaterialTheme.typography.bodySmall)
                }
            }
            is InstallState.WaitingForUser -> {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(16.dp), look.ionDeep, strokeWidth = 2.dp)
                    Text("Confirm install of v${installState.release.version} in Android…", color = look.muted, style = MaterialTheme.typography.bodySmall)
                }
            }
            is InstallState.PermissionRequired -> {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(look.level4)
                        .padding(10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "Allow TwoDB Hub to install apps to finish installing v${installState.release.version}.",
                        Modifier.weight(1f),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    TextButton("Allow", onOpenPermissionSettings, kind = Kind.Primary)
                }
            }
            is InstallState.Succeeded -> {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.CircleCheck, null, Modifier.size(16.dp), tint = look.success)
                        Text("Installed v${installState.release.version}", color = look.success, style = MaterialTheme.typography.bodySmall)
                    }
                    TextButton("Dismiss", onDismissState, kind = Kind.Ghost)
                }
            }
            is InstallState.Failed -> {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(look.danger.copy(alpha = 0.1f))
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(installState.reason, color = look.danger, style = MaterialTheme.typography.bodySmall)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (installState.release.downloadUrl.isNotBlank()) {
                            TextButton("Retry", { onInstallLatest(installState.release) }, kind = Kind.Secondary)
                        }
                        TextButton("Dismiss", onDismissState, kind = Kind.Ghost)
                    }
                }
            }
            InstallState.Idle -> {}
        }

        // Action row: Install / Update / Open / Releases.
        val busy = installState is InstallState.Downloading || installState is InstallState.Preparing || installState is InstallState.WaitingForUser
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val latest = entry.latest
            when {
                entry.hasUpdate && latest != null -> {
                    TextButton(
                        text = "Update to ${latest.version}",
                        onClick = { onInstallLatest(latest) },
                        kind = Kind.Primary,
                        icon = Icons.Download,
                        enabled = !busy,
                    )
                }
                entry.installed == null && latest != null -> {
                    TextButton(
                        text = "Install",
                        onClick = { onInstallLatest(latest) },
                        kind = Kind.Primary,
                        icon = Icons.Download,
                        enabled = !busy,
                    )
                }
                entry.installed != null && !isSelf && entry.installed.canLaunch -> {
                    TextButton(
                        text = "Open",
                        onClick = onOpenApp,
                        kind = Kind.Secondary,
                    )
                }
            }

            if (entry.installed != null && entry.hasUpdate && !isSelf && entry.installed.canLaunch) {
                TextButton("Open", onOpenApp, kind = Kind.Secondary)
            }

            Spacer(Modifier.weight(1f))

            if (entry.releases.isNotEmpty()) {
                TextButton(
                    text = "Releases (${entry.releases.size})",
                    onClick = onShowVersions,
                    kind = Kind.Ghost,
                )
            }
        }
    }
}

@Composable
private fun VersionsDialog(
    entry: AppEntry,
    installState: InstallState,
    onInstall: (ApkRelease) -> Unit,
    onClose: () -> Unit,
) {
    val busy = installState is InstallState.Downloading || installState is InstallState.Preparing || installState is InstallState.WaitingForUser
    AlertDialog(
        onDismissRequest = onClose,
        confirmButton = { TextButton("Close", onClose, kind = Kind.Ghost) },
        containerColor = look.level3,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("${entry.info.name} releases", style = MaterialTheme.typography.titleLarge)
                Text(entry.info.packageName, color = look.muted, fontFamily = Mono, style = MaterialTheme.typography.bodySmall)
            }
        },
        text = {
            LazyColumn(
                Modifier.heightIn(max = 420.dp).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(entry.releases, key = { "${it.tag}/${it.assetName}" }) { rel ->
                    val isInstalled = entry.installed?.versionName == rel.version
                    val isLatest = rel == entry.latest
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(look.level4)
                            .border(1.dp, look.outline, RoundedCornerShape(10.dp))
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("v${rel.version}", fontFamily = Mono, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                if (isLatest) Tag("Latest", strong = true)
                                if (isInstalled) Tag("Installed")
                            }
                            Text(
                                "${formatDate(rel.publishedAt)} · ${formatBytes(rel.sizeBytes)}",
                                color = look.muted,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        TextButton(
                            text = if (isInstalled) "Reinstall" else "Install",
                            onClick = { onInstall(rel) },
                            kind = if (isLatest && !isInstalled) Kind.Primary else Kind.Secondary,
                            enabled = !busy,
                        )
                    }
                }
            }
        },
    )
}

internal fun formatBytes(bytes: Long): String = when {
    bytes <= 0L -> "0 B"
    bytes < 1024L -> "$bytes B"
    bytes < 1024L * 1024L -> "%.1f KB".format(bytes / 1024.0)
    else -> "%.1f MB".format(bytes / (1024.0 * 1024.0))
}

internal fun formatDate(iso: String): String =
    iso.take(10).ifBlank { "Unknown date" }
