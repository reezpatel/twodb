package io.twodb.kit

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** In the browser of the user, where passkeys and a session of TwoDB may be. Never inside the app, which could then read them. False if there is none. */
fun openBrowser(context: Context, page: String): Boolean {
    val tab = CustomTabsIntent.Builder().setShowTitle(true).setShareState(CustomTabsIntent.SHARE_STATE_OFF).build()
    // Otherwise an installed web app of TwoDB could open instead, and never come back.
    CustomTabsClient.getPackageName(context, null)?.let(tab.intent::setPackage)
    return try { tab.launchUrl(context, page.toUri()); true } catch (_: ActivityNotFoundException) {
        try { context.startActivity(Intent(Intent.ACTION_VIEW, page.toUri())); true } catch (_: ActivityNotFoundException) { false }
    }
}

/** The first screen, and the one for another server. */
@Composable
fun SignInScreen(kit: Kit, modifier: Modifier = Modifier, onBack: (() -> Unit)? = null, browser: (Context, String) -> Boolean = ::openBrowser) {
    val state by kit.signIn.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var server by rememberSaveable { mutableStateOf(kit.lastServer) }
    var noBrowser by rememberSaveable { mutableStateOf(false) }
    var pairing by remember { mutableStateOf<Job?>(null) }
    DisposableEffect(Unit) { onDispose { pairing?.cancel() } }
    fun begin() { scope.launch { kit.startSignIn(server)?.let { noBrowser = !browser(context, it) } } }
    fun code() { pairing?.cancel(); pairing = scope.launch { kit.signInWithCode(server) } }
    fun stop() { pairing?.cancel(); pairing = null; kit.stopSignIn() }

    Column(modifier.fillMaxSize().background(look.paper)) {
        if (onBack != null) Head("Another server", onBack = { stop(); onBack() })
        Column(Modifier.fillMaxSize().then(if (onBack == null) Modifier.safeDrawingPadding() else Modifier.navigationBarsPadding().imePadding()).verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            if (onBack == null) {
                Text(kit.app.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                Text("Sign in to your TwoDB server.", color = look.muted, textAlign = TextAlign.Center)
            }
            val s = state
            Column(Modifier.widthIn(max = 420.dp).fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                if (s is SignInState.Code) {
                    val spoken = s.code.toList().joinToString(" ")
                    Text("Open TwoDB on a device where you are signed in, and add a device with this code:", textAlign = TextAlign.Center)
                    SelectionContainer(Modifier.align(Alignment.CenterHorizontally)) { Text(s.code, Modifier.semantics { contentDescription = "The code is $spoken" }, fontFamily = Mono, fontSize = 32.sp, lineHeight = 40.sp, textAlign = TextAlign.Center) }
                    Row(Modifier.align(Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(16.dp), look.muted, strokeWidth = 2.dp)
                        Text("Waiting for it to be allowed…", color = look.muted)
                    }
                    TextButton("Cancel", ::stop, Modifier.fillMaxWidth(), Kind.Secondary)
                } else {
                    val ready = server.isNotBlank() && s != SignInState.Busy
                    Field(server, { server = it }, "Address of the server", placeholder = "twodb.example.com", showLabel = true, keyboard = KeyboardType.Uri, action = ImeAction.Go, onAction = { if (ready) begin() })
                    when {
                        s is SignInState.Failed -> Text(s.why, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, look.danger)
                        noBrowser -> Text("This phone has no browser. Sign in with a code instead.", Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, look.danger)
                        s == SignInState.InBrowser -> Text("Go on in the browser. It comes back here by itself.", Modifier.semantics { liveRegion = LiveRegionMode.Polite }, look.muted)
                        else -> {}
                    }
                    TextButton(if (s == SignInState.InBrowser) "Open the browser again" else "Sign in", ::begin, Modifier.fillMaxWidth(), enabled = ready, busy = s == SignInState.Busy)
                    TextButton("Sign in with a code", ::code, Modifier.fillMaxWidth(), Kind.Ghost, enabled = ready)
                }
            }
        }
    }
}
