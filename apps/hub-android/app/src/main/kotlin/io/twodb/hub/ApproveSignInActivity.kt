package io.twodb.hub

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.graphics.drawable.toBitmap
import io.twodb.kit.*
import kotlinx.coroutines.launch

/**
 * Handles `io.twodb.hub.ACTION_SIGN_IN` from other TwoDB Android apps.
 *
 * Security model:
 * - The calling app starts a standard TwoDB pairing request (`startPairing`), gets an ephemeral 8-char code,
 *   and starts this activity via `startActivityForResult`.
 * - Hub verifies the caller via Android's `callingPackage`, previews the code on the server (`kernel.pairing.preview`),
 *   shows the verified caller and chosen workspace, and only approves (`kernel.pairing.approve`) on explicit user tap.
 * - No secret or API key ever crosses Android IPC.
 */
class ApproveSignInActivity : ComponentActivity() {
    private val app get() = application as HubApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val code = intent.getStringExtra(EXTRA_CODE).orEmpty().trim()
        val server = intent.getStringExtra(EXTRA_SERVER).orEmpty().trim().ifEmpty { HubStore.DEFAULT_SERVER }
        val requestedWorkspace = intent.getStringExtra(EXTRA_WORKSPACE)
        val callerPkg = callingPackage
        val callerInfo = callerPkg?.let { resolveCaller(it) }
        val displayApp = callerInfo?.label ?: intent.getStringExtra(EXTRA_APP_NAME)?.takeIf { it.isNotBlank() } ?: "Another app"

        app.kit.scope.launch { app.kit.start() }

        setContent {
            KitTheme {
                ApproveSignInScreen(
                    app = app,
                    server = server,
                    code = code,
                    appName = displayApp,
                    packageName = callerPkg,
                    appIcon = callerInfo?.icon,
                    requestedWorkspace = requestedWorkspace,
                    onApproved = { approvedServer, workspaceId, workspaceName ->
                        setResult(
                            Activity.RESULT_OK,
                            Intent().apply {
                                putExtra(EXTRA_SERVER, approvedServer)
                                putExtra(EXTRA_WORKSPACE, workspaceId)
                                putExtra(EXTRA_WORKSPACE_NAME, workspaceName)
                            },
                        )
                        finish()
                    },
                    onCancel = {
                        setResult(Activity.RESULT_CANCELED)
                        finish()
                    },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val data = intent.data ?: return
        if (app.kit.isReturn(data)) {
            app.kit.scope.launch {
                app.kit.start()
                app.kit.finishSignIn(data)
            }
        }
    }

    private data class CallerInfo(val label: String, val icon: Drawable?)

    private fun resolveCaller(pkg: String): CallerInfo? = try {
        val ai = if (Build.VERSION.SDK_INT >= 33) {
            packageManager.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            packageManager.getApplicationInfo(pkg, 0)
        }
        CallerInfo(
            label = packageManager.getApplicationLabel(ai).toString(),
            icon = try { packageManager.getApplicationIcon(ai) } catch (_: Exception) { null },
        )
    } catch (_: Exception) {
        null
    }

    companion object {
        const val ACTION_SIGN_IN = "io.twodb.hub.ACTION_SIGN_IN"
        const val EXTRA_SERVER = "server"
        const val EXTRA_CODE = "code"
        const val EXTRA_APP_NAME = "app_name"
        const val EXTRA_WORKSPACE = "workspace"
        const val EXTRA_WORKSPACE_NAME = "workspace_name"
    }
}

@Composable
private fun ApproveSignInScreen(
    app: HubApp,
    server: String,
    code: String,
    appName: String,
    packageName: String?,
    appIcon: Drawable?,
    requestedWorkspace: String?,
    onApproved: (server: String, workspaceId: String, workspaceName: String) -> Unit,
    onCancel: () -> Unit,
) {
    val session by app.kit.session.collectAsState()
    val homes by app.kit.homes.collectAsState()
    val names by app.kit.names.collectAsState()
    val profiles by app.store.profiles.collectAsState()
    val scope = rememberCoroutineScope()

    val matchingHomes = remember(homes, server) {
        val target = HubStore.normalizeServer(server)
        homes.filter { HubStore.normalizeServer(it.server) == target }
    }
    val activeId = (session as? Session.In)?.workspace?.home?.id
    var selectedHomeId by remember(matchingHomes, requestedWorkspace, activeId) {
        mutableStateOf(
            matchingHomes.firstOrNull { it.workspace == requestedWorkspace || it.id == requestedWorkspace }?.id
                ?: matchingHomes.firstOrNull { it.id == activeId }?.id
                ?: matchingHomes.firstOrNull()?.id,
        )
    }

    var previewName by remember { mutableStateOf<String?>(null) }
    var previewError by remember { mutableStateOf<String?>(null) }
    var previewing by remember { mutableStateOf(false) }
    var approving by remember { mutableStateOf(false) }
    var approveError by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(selectedHomeId, code) {
        val homeId = selectedHomeId ?: return@LaunchedEffect
        if (code.isBlank()) return@LaunchedEffect
        previewing = true
        previewError = null
        try {
            previewName = app.store.previewPairing(homeId, code)
        } catch (e: Exception) {
            previewError = e.words
        } finally {
            previewing = false
        }
    }

    val iconBitmap = remember(appIcon) {
        appIcon?.let { runCatching { it.toBitmap(96, 96).asImageBitmap() }.getOrNull() }
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(look.paper)
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            Modifier
                .widthIn(max = 420.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(look.level3)
                .border(1.dp, look.outline, RoundedCornerShape(16.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (iconBitmap != null) {
                Image(iconBitmap, null, Modifier.size(52.dp).clip(RoundedCornerShape(12.dp)))
            } else {
                Avatar(appName, null, size = 52.dp, square = true)
            }

            Text("Sign in to $appName", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)

            if (packageName != null) {
                Text(packageName, color = look.muted, fontFamily = Mono, style = MaterialTheme.typography.bodySmall)
            }

            if (code.isBlank()) {
                Text("The requesting app did not provide a sign-in code.", color = look.danger, textAlign = TextAlign.Center)
                TextButton("Close", onCancel, Modifier.fillMaxWidth(), Kind.Secondary)
            } else if (session is Session.Opening) {
                CircularProgressIndicator(Modifier.size(28.dp), look.ionDeep, strokeWidth = 2.5.dp)
                Text("Loading your TwoDB Hub account…", color = look.muted)
            } else if (matchingHomes.isEmpty()) {
                Text(
                    "TwoDB Hub is not signed in to ${server.removePrefix("https://").removePrefix("http://")} yet. Sign in to Hub first, then approve this app.",
                    color = look.muted,
                    textAlign = TextAlign.Center,
                )
                val context = androidx.compose.ui.platform.LocalContext.current
                TextButton(
                    "Sign in to Hub",
                    onClick = {
                        scope.launch {
                            app.kit.startSignIn(server)?.let { openBrowser(context, it) }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
                TextButton("Cancel", onCancel, Modifier.fillMaxWidth(), Kind.Ghost)
            } else {
                val chosen = matchingHomes.firstOrNull { it.id == selectedHomeId } ?: matchingHomes.first()
                val profile = profiles[chosen.id]

                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(look.level4)
                        .border(1.dp, look.outline, RoundedCornerShape(10.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        "Account: ${profile?.name ?: "Signed in"}",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        "Server: ${chosen.server.substringAfter("://")}",
                        color = look.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    if (previewing) {
                        Text("Verifying request with server…", color = look.muted, style = MaterialTheme.typography.bodySmall)
                    } else if (previewName != null) {
                        Text("Device label: $previewName", color = look.muted, style = MaterialTheme.typography.bodySmall)
                    }
                    Text("Code: $code", color = look.muted, fontFamily = Mono, style = MaterialTheme.typography.bodySmall)
                }

                if (matchingHomes.size > 1) {
                    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Choose workspace", style = MaterialTheme.typography.labelLarge)
                        for (h in matchingHomes) {
                            val wsName = profiles[h.id]?.workspace_name ?: names[h.id] ?: h.workspace
                            val picked = h.id == chosen.id
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .selectable(picked, role = Role.RadioButton) { selectedHomeId = h.id }
                                    .padding(horizontal = 8.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                RadioButton(picked, null, colors = RadioButtonDefaults.colors(look.ionDeep))
                                Text(wsName, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                } else {
                    val wsName = profiles[chosen.id]?.workspace_name ?: names[chosen.id] ?: chosen.server.substringAfter("://")
                    Text("Workspace: $wsName", color = look.muted, style = MaterialTheme.typography.bodyMedium)
                }

                val err = approveError ?: previewError
                if (err != null) {
                    Text(err, color = look.danger, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
                }

                TextButton(
                    text = "Allow $appName",
                    onClick = {
                        if (approving) return@TextButton
                        approving = true
                        approveError = null
                        scope.launch {
                            try {
                                app.store.approvePairing(chosen.id, code)
                                val wsName = profiles[chosen.id]?.workspace_name ?: names[chosen.id] ?: ""
                                onApproved(chosen.server, chosen.workspace, wsName)
                            } catch (e: Exception) {
                                approveError = e.words
                                approving = false
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !approving && previewError == null,
                    busy = approving,
                )
                TextButton("Deny", onCancel, Modifier.fillMaxWidth(), Kind.Ghost, enabled = !approving)
            }
        }
    }
}
