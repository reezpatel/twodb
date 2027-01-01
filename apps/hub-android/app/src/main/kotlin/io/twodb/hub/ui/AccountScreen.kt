package io.twodb.hub.ui

import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import io.twodb.hub.HubApp
import io.twodb.kit.*
import kotlinx.coroutines.launch

@Composable
fun AccountScreen(app: HubApp, onAddServer: () -> Unit) {
    val session by app.kit.session.collectAsState()
    val profiles by app.store.profiles.collectAsState()
    val names by app.kit.names.collectAsState()
    val sync by app.store.syncState.collectAsState()
    val scope = rememberCoroutineScope()

    when (val s = session) {
        Session.Opening -> {
            Box(Modifier.fillMaxSize().background(look.paper), Alignment.Center) {
                CircularProgressIndicator(color = look.ionDeep)
            }
        }
        Session.SignedOut, is Session.Failed -> {
            Column(Modifier.fillMaxSize().background(look.paper)) {
                Head("Account", about = "Manage your TwoDB sign-in")
                SignInScreen(app.kit, Modifier.weight(1f))
            }
        }
        is Session.In -> {
            val home = s.workspace.home
            val me = profiles[home.id]
            val wsName = me?.workspace_name ?: names[home.id] ?: home.server.substringAfter("://")

            Column(Modifier.fillMaxSize().background(look.paper)) {
                Head("Account", about = home.server.substringAfter("://"))
                SyncBanner(
                    state = sync,
                    onAgain = { scope.launch { runCatching { s.workspace.syncNow() } } },
                    onSignIn = onAddServer,
                )

                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    // Signed-in profile card.
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(look.level3)
                            .border(1.dp, look.outline, RoundedCornerShape(14.dp))
                            .padding(16.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Avatar(me?.name ?: wsName, null, size = 48.dp, online = sync.problem == null)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(me?.name ?: "Signed in", style = MaterialTheme.typography.titleMedium)
                                if (me?.super_admin == true) Tag("Admin", strong = true)
                            }
                            Text(wsName, style = MaterialTheme.typography.bodyMedium)
                            Text(home.server.substringAfter("://"), color = look.muted, fontFamily = Mono, style = MaterialTheme.typography.bodySmall)
                        }
                    }

                    // Approve a pairing code from any TwoDB app or device.
                    ApproveCodeCard(app = app, activeHomeId = home.id, workspaceName = wsName)

                    // Workspaces & accounts switcher.
                    Section(
                        title = "Workspaces",
                        text = "Other TwoDB Android apps share the active workspace when you sign in with TwoDB Hub.",
                    ) {
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(look.level3)
                                .border(1.dp, look.outline, RoundedCornerShape(14.dp))
                                .padding(vertical = 4.dp),
                        ) {
                            Workspaces(app.kit, onAnother = onAddServer)
                        }
                    }

                    // Shared login info card.
                    Section(
                        title = "Shared sign-in",
                        text = "How other TwoDB apps on this phone use your Hub login.",
                    ) {
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(look.level3)
                                .border(1.dp, look.outline, RoundedCornerShape(14.dp))
                                .padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text("1. Open any TwoDB app and tap \"Sign in with TwoDB Hub\".", style = MaterialTheme.typography.bodyMedium)
                            Text("2. Confirm in TwoDB Hub with one tap — each app gets its own revocable device key.", style = MaterialTheme.typography.bodyMedium)
                            Text("3. For older app versions, choose \"Sign in with a code\" and paste the code above.", color = look.muted, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ApproveCodeCard(app: HubApp, activeHomeId: String, workspaceName: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val toasts = LocalToasts.current

    var code by rememberSaveable { mutableStateOf("") }
    var previewDevice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun lookup() {
        val cleaned = code.trim()
        if (cleaned.isEmpty() || busy) return
        busy = true
        error = null
        previewDevice = null
        scope.launch {
            try {
                previewDevice = app.store.previewPairing(activeHomeId, cleaned)
            } catch (e: Exception) {
                error = e.words
            } finally {
                busy = false
            }
        }
    }

    fun approve() {
        val cleaned = code.trim()
        if (cleaned.isEmpty() || busy) return
        busy = true
        error = null
        scope.launch {
            try {
                app.store.approvePairing(activeHomeId, cleaned)
                val device = previewDevice ?: "Device"
                code = ""
                previewDevice = null
                toasts.say("Approved $device for $workspaceName")
            } catch (e: Exception) {
                error = e.words
            } finally {
                busy = false
            }
        }
    }

    Section(
        title = "Approve an app or device",
        text = "Enter a sign-in code shown in any TwoDB app to sign it into \"$workspaceName\".",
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
                value = code,
                onValue = {
                    code = it.uppercase()
                    previewDevice = null
                    error = null
                },
                label = "Sign-in code",
                placeholder = "7K2M-X9QD",
                showLabel = true,
                action = ImeAction.Done,
                onAction = { if (previewDevice != null) approve() else lookup() },
                trailing = {
                    TextButton(
                        text = "Paste",
                        onClick = {
                            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                            val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()?.trim().orEmpty()
                            if (clip.isNotBlank()) {
                                code = clip.uppercase()
                                previewDevice = null
                                error = null
                            }
                        },
                        kind = Kind.Ghost,
                    )
                },
            )

            if (previewDevice != null) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(look.level4)
                        .padding(10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Smartphone, null, Modifier.size(18.dp), tint = look.ionDeep)
                    Column(Modifier.weight(1f)) {
                        Text(previewDevice!!, fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodyMedium)
                        Text("Will be signed into $workspaceName", color = look.muted, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            if (error != null) {
                Text(error!!, color = look.danger, style = MaterialTheme.typography.bodySmall)
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (previewDevice == null) {
                    TextButton(
                        text = "Check code",
                        onClick = ::lookup,
                        modifier = Modifier.weight(1f),
                        enabled = code.trim().length >= 4 && !busy,
                        busy = busy,
                    )
                } else {
                    TextButton(
                        text = "Allow sign-in",
                        onClick = ::approve,
                        modifier = Modifier.weight(1f),
                        enabled = !busy,
                        busy = busy,
                    )
                    TextButton(
                        text = "Cancel",
                        onClick = { previewDevice = null; error = null },
                        kind = Kind.Ghost,
                        enabled = !busy,
                    )
                }
            }
        }
    }
}
