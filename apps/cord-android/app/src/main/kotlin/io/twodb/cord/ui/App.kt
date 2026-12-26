package io.twodb.cord.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import io.twodb.cord.*
import io.twodb.kit.*

@Composable
fun App(app: CordApp) = KitTheme {
    Surface(Modifier.fillMaxSize(), color = look.paper, contentColor = look.ink) {
        ToastArea {
            val kit = app.kit
            val s by kit.session.collectAsState()
            val c by app.session.collectAsState()
            when (val now = s) {
                Session.Opening -> Loading(Modifier.safeDrawingPadding())
                is Session.Failed -> Column(Modifier.safeDrawingPadding()) { Empty("Cord cannot open what is on this phone", icon = Icons.CircleAlert, text = now.why) { val scope = kit.scope; TextButton("Try again", { scope.launchCatching({}) { kit.start() } }) } }
                Session.SignedOut -> SignInScreen(kit)
                is Session.In -> c?.takeIf { it.w === now.workspace }?.let { key(it.w.home.id) { CompositionLocalProvider(LocalCord provides it) { Frame() } } } ?: Loading(Modifier.safeDrawingPadding())
            }
            RemovedDialogs(kit)
        }
    }
}

/** One workspace: the screen on top, and what is about all of them. */
@Composable
fun Frame() {
    val c = cord
    val stack by c.nav.stack.collectAsState()
    val known by c.store.known.collectAsState()
    val sync by c.store.sync.collectAsState()
    val refused by c.store.refused.collectAsState()
    val shared by c.shared.collectAsState()
    val toasts = LocalToasts.current
    LaunchedEffect(c) { c.said.collect(toasts::say) }
    // After Android has ended the app, it goes on where it was.
    var saved by rememberSaveable(c.w.home.id, stateSaver = listSaver<List<String>, String>({ it }, { it })) { mutableStateOf(emptyList()) }
    val before = remember(c) { saved }
    LaunchedEffect(c) {
        if (c.nav.stack.value.size == 1 && before.size > 1) c.nav.stack.value = before.mapNotNull(Route::of).ifEmpty { listOf(Route.Chats) }
        c.nav.stack.collect { s -> saved = s.map { it.path } }
    }

    val outside = LocalUriHandler.current
    val links = remember(c, outside) {
        object : UriHandler {
            override fun openUri(uri: String) {
                val to = uri.toUri()
                val here = Route.ofLink(to)?.takeIf { homeOf(to, listOf(c.w.home), null) != null }
                if (here != null) c.nav.go(here) else try { outside.openUri(uri) } catch (_: RuntimeException) { toasts.say("This phone has no app for this link.") }
            }
        }
    }
    CompositionLocalProvider(LocalUriHandler provides links) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val wide = maxWidth >= 840.dp
            Column(Modifier.fillMaxSize()) {
                val share = shared
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    when {
                        !known.ready && known.error != null -> Column(Modifier.safeDrawingPadding().padding(16.dp)) { Empty(known.error!!, icon = Icons.CircleAlert) { TextButton("Try again", c.store::again) }; Workspaces(c.kit, { c.nav.go(Route.AddServer) }) }
                        share != null -> ShareScreen(share)
                        else -> Screens(stack, wide)
                    }
                }
                // Below the keyboard, both would only take room away from the field above it.
                if (WindowInsets.isImeVisible) return@Column
                SyncBanner(sync, c.store::tryNow, { c.nav.go(Route.AddServer) }, if (stack.size > 2 || share != null) Modifier.navigationBarsPadding() else Modifier)
                val top = stack.last()
                if (share == null && (top == Route.Chats || top == Route.Threads || top == Route.Settings)) Bar(top, known)
            }
        }
    }
    RefusedDialog(refused, c.store::dismiss)
}

@Composable
private fun Screens(stack: List<Route>, wide: Boolean) {
    val c = cord
    val holder = rememberSaveableStateHolder()
    BackHandler(stack.size > 1) { c.nav.back() }
    fun keyOf(i: Int, r: Route) = "$i ${if (r is Route.Talk) r.place.key else r.path}"
    val keys = stack.mapIndexed(::keyOf)
    val before = remember { mutableStateOf(keys) }
    // What was left does not open again with its old text and place.
    LaunchedEffect(keys) { for (k in before.value - keys.toSet()) holder.removeState(k); before.value = keys }
    val top = stack.last()
    @Composable fun show(r: Route) = holder.SaveableStateProvider(keys[stack.lastIndexOf(r)]) { Screen(r) }
    if (!wide) { show(top); return }
    Row(Modifier.fillMaxSize()) {
        Box(Modifier.width(360.dp).fillMaxHeight()) { holder.SaveableStateProvider("list") { Screen(Route.Chats) } }
        VerticalDivider(color = look.outline)
        Box(Modifier.weight(1f).fillMaxHeight(), Alignment.Center) { if (top == Route.Chats) Empty("Choose a chat", icon = Icons.MessagesSquare, text = "Or begin a new one with the button above the list.") else show(top) }
    }
}
@Composable
private fun Screen(r: Route) = when (r) {
    Route.Chats -> ChatList()
    Route.Threads -> ThreadsScreen()
    Route.Settings -> SettingsScreen()
    Route.Starred -> StarredScreen()
    is Route.Search -> SearchScreen(r)
    is Route.Talk -> key(r.place) { ChatScreen(r) }
    is Route.Info -> InfoScreen(r.chat)
    is Route.Who -> PersonScreen(r.id)
    Route.NewChat -> NewChatScreen()
    is Route.NewGroup -> GroupScreen(r.chat)
    Route.AddServer -> {
        val c = cord
        val arrivals by c.kit.arrivals.collectAsState()
        val begun = rememberSaveable { arrivals }
        // The same workspace again: this screen would stay.
        LaunchedEffect(arrivals) { if (arrivals != begun) c.nav.go(Route.Chats) }
        SignInScreen(c.kit, onBack = { c.nav.back() })
    }
}

@Composable
private fun Bar(top: Route, known: Known) {
    val c = cord
    val now = rememberNow()
    val unread = known.chats.values.count { it.isNew && it.mine?.archived != true && !it.muted(now) }
    val colors = NavigationBarItemDefaults.colors(selectedIconColor = look.ink, selectedTextColor = look.ink, indicatorColor = look.ionDeep.copy(alpha = .22f), unselectedIconColor = look.muted, unselectedTextColor = look.muted)
    NavigationBar(containerColor = look.level2) {
        @Composable fun item(r: Route, name: String, icon: androidx.compose.ui.graphics.vector.ImageVector, n: Int = 0) = NavigationBarItem(
            top == r, { c.nav.go(r) }, { BadgedBox({ if (n > 0) Count(n, Modifier.semantics { contentDescription = "$n new" }) }) { Icon(icon, null, Modifier.size(20.dp)) } }, label = { Text(name) }, colors = colors,
        )
        item(Route.Chats, "Chats", Icons.MessageSquare, unread)
        item(Route.Threads, "Threads", Icons.MessagesSquare, known.threads)
        item(Route.Settings, "Settings", Icons.Settings)
    }
}

/** Asks once for notifications, with the reason beside it. It can be put away, and everything else goes on. */
@Composable
fun AskForNotifications() {
    val context = LocalContext.current
    val choices = remember { Choices(context.applicationContext) }
    var there by remember { mutableStateOf(!choices.asked && Notices.toAsk(context) != null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    if (!there) return
    val done = { choices.asked = true; there = false }
    Row(Modifier.background(look.level3), verticalAlignment = Alignment.CenterVertically) {
        Banner("Show a notification when somebody writes to you?", Modifier.weight(1f), Icons.Bell, action = "Allow" to { done(); Notices.toAsk(context)?.let(ask::launch) })
        IconButton("Not now", Icons.X, done)
    }
}
