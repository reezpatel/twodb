package io.twodb.engage.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import io.twodb.engage.*
import io.twodb.engage.sms.SmsWork
import io.twodb.kit.*
import kotlinx.coroutines.launch

@Composable
fun App(app: EngageApp) = KitTheme {
    Surface(Modifier.fillMaxSize(), color = look.paper, contentColor = look.ink) {
        ToastArea {
            val kit = app.kit
            val s by kit.session.collectAsState()
            val c by app.session.collectAsState()
            when (val now = s) {
                Session.Opening -> Loading(Modifier.safeDrawingPadding())
                is Session.Failed -> Column(Modifier.safeDrawingPadding()) { Empty("Engage cannot open what is on this phone", icon = Icons.CircleAlert, text = now.why) { TextButton("Try again", { kit.scope.launchCatching({}) { kit.start() } }) } }
                Session.SignedOut -> SignInScreen(kit)
                is Session.In -> c?.takeIf { it.w === now.workspace }?.let { key(it.w.home.id) { CompositionLocalProvider(LocalEngage provides it) { Frame() } } } ?: Loading(Modifier.safeDrawingPadding())
            }
            RemovedDialogs(kit)
        }
    }
}

/** One workspace: the screen on top, and what is about all of them. */
@Composable
private fun Frame() {
    val c = engage
    val stack by c.nav.stack.collectAsState()
    val known = known()
    val sync by c.store.sync.collectAsState()
    val refused by c.store.refused.collectAsState()
    val toasts = LocalToasts.current
    LaunchedEffect(c) { c.said.collect { toasts.say(it.text, it.action) } }
    // After Android has ended the app, it goes on where it was.
    var saved by rememberSaveable(c.w.home.id, stateSaver = listSaver<List<String>, String>({ it }, { it })) { mutableStateOf(emptyList()) }
    val before = remember(c) { saved }
    LaunchedEffect(c) {
        if (c.nav.stack.value == listOf(Route.Mail()) && before.isNotEmpty()) c.nav.stack.value = before.mapNotNull(Route::of).ifEmpty { listOf(Route.Mail()) }
        c.nav.stack.collect { s -> saved = s.map { it.path } }
    }
    val outside = LocalUriHandler.current
    val links = remember(c, outside) {
        object : UriHandler {
            override fun openUri(uri: String) {
                val to = uri.toUri()
                val here = Route.ofLink(to)?.takeIf { homeOf(to, listOf(c.w.home), null) != null }
                if (here != null) c.nav.go(here) else if (to.scheme.equals("mailto", ignoreCase = true)) c.write(readMailto(uri)) else try { outside.openUri(uri) } catch (_: RuntimeException) { toasts.say("This phone has no app for this link.") }
            }
        }
    }
    val menu = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val top = stack.last()
    CompositionLocalProvider(LocalUriHandler provides links, LocalMenu provides { scope.launch { menu.open() } }) {
        ModalNavigationDrawer({ ModalDrawerSheet(drawerContainerColor = look.level2, drawerContentColor = look.ink) { SideMenu(top) { scope.launch { menu.close() } } } }, drawerState = menu, gesturesEnabled = menu.isOpen) {
            // The one that was added last comes first. So it is only added when the menu opens; the screens add theirs later than this place.
            if (menu.isOpen) BackHandler { scope.launch { menu.close() } }
            Column(Modifier.fillMaxSize()) {
                BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                    if (!known.ready && known.error != null) Column(Modifier.safeDrawingPadding().padding(16.dp)) { Empty(known.error, icon = Icons.CircleAlert) { TextButton("Try again", c.store::again) }; Workspaces(c.kit, { c.nav.go(Route.AddServer) }) }
                    else if (!known.ready) Loading(Modifier.safeDrawingPadding())
                    else Screens(stack, maxWidth >= 840.dp)
                }
                // Below the keyboard, both would only take room away from the field above it.
                if (WindowInsets.isImeVisible) return@Column
                SyncBanner(sync, c.store::syncNow, { c.nav.go(Route.AddServer) }, if (!top.main) Modifier.navigationBarsPadding() else Modifier)
                if (top.main) Bar(top)
            }
        }
    }
    RefusedDialog(refused.map { it.copy(name = whatOf(it)) }, c.store::dismiss)
}

@Composable
private fun Screens(stack: List<Route>, wide: Boolean) {
    val c = engage
    val holder = rememberSaveableStateHolder()
    BackHandler(stack.size > 1) { c.nav.back() }
    val keys = stack.mapIndexed { i, r -> "$i ${if (r is Route.Days) "/calendar" else r.path}" }
    val before = remember { mutableStateOf(keys) }
    // What was left does not open again with its old text and place.
    LaunchedEffect(keys) { for (k in before.value - keys.toSet()) holder.removeState(k); before.value = keys }
    @Composable fun show(i: Int) = holder.SaveableStateProvider(keys[i]) { key(keys[i]) { Screen(stack[i]) } }
    val top = stack.lastIndex
    // On a large screen, the list stays beside what was opened from it.
    val list = if (wide && (stack[top] is Route.Conversation || stack[top] is Route.SmsTalk || stack[top] is Route.Person)) stack.subList(0, top).indexOfLast { it.main || it is Route.Search } else -1
    if (list < 0) { Box(Modifier.fillMaxSize(), Alignment.TopCenter) { Box(if (stack[top] is Route.Settings || stack[top] is Route.Write) Modifier.widthIn(max = 840.dp) else Modifier) { show(top) } }; return }
    Row(Modifier.fillMaxSize()) {
        Box(Modifier.width(380.dp).fillMaxHeight()) { show(list) }
        VerticalDivider(color = look.outline)
        Box(Modifier.weight(1f).fillMaxHeight()) { show(top) }
    }
}
@Composable
private fun Screen(r: Route) = when (r) {
    is Route.Mail -> if (r.view == "drafts") DraftsScreen() else MailScreen(r)
    is Route.Conversation -> ConversationScreen(r.id)
    is Route.Write -> WriteScreen(r.draft)
    is Route.Days -> CalendarScreen(r)
    Route.Contacts -> ContactsScreen()
    is Route.Person -> PersonScreen(r.id)
    is Route.SmsList -> SmsListScreen(r)
    is Route.SmsTalk -> SmsTalkScreen(r.id)
    is Route.SmsNew -> SmsNewScreen(r)
    is Route.Search -> SearchScreen(r)
    is Route.Settings -> SettingsScreen(r.page)
    Route.AddServer -> {
        val c = engage
        val arrivals by c.kit.arrivals.collectAsState()
        val begun = rememberSaveable { arrivals }
        // The same workspace again: this screen would stay.
        LaunchedEffect(arrivals) { if (arrivals != begun) c.nav.go(Route.Mail()) }
        SignInScreen(c.kit, onBack = { c.nav.back() })
    }
}
@Composable
private fun Bar(top: Route) {
    val c = engage
    val start = known().start
    val colors = NavigationBarItemDefaults.colors(selectedIconColor = look.ink, selectedTextColor = look.ink, indicatorColor = look.ionDeep.copy(alpha = .22f), unselectedIconColor = look.muted, unselectedTextColor = look.muted)
    NavigationBar(containerColor = look.level2) {
        @Composable fun item(r: Route, on: Boolean, name: String, icon: ImageVector, n: Int = 0) =
            NavigationBarItem(on, { c.nav.go(r) }, { BadgedBox({ if (n > 0) Count(n, Modifier.semantics { contentDescription = "$n unread" }) }) { Icon(icon, null, Modifier.size(20.dp)) } }, label = { Text(name, maxLines = 1) }, colors = colors)
        item(Route.Mail(), top is Route.Mail, "Mail", Icons.Mail, start.unreadMail())
        item(Route.Days(), top is Route.Days, "Calendar", Icons.CalendarDays)
        item(Route.Contacts, top == Route.Contacts, "Contacts", Icons.Contact)
        if (hasSms()) item(Route.SmsList(), top is Route.SmsList, "SMS", Icons.MessageSquare, start.unreadSms)
    }
}
/** On a phone, or once one has sent its messages here. */
@Composable fun hasSms(): Boolean { val context = LocalContext.current; return known().start.lines.isNotEmpty() || remember { SmsWork.canHave(context) } }

val VIEW_ICONS = mapOf("inbox" to Icons.Inbox, "starred" to Icons.Star, "snoozed" to Icons.Clock, "sent" to Icons.Send, "drafts" to Icons.FileText, "archive" to Icons.Archive, "all" to Icons.Mails, "spam" to Icons.OctagonAlert, "trash" to Icons.Trash2)
@Composable
private fun SideMenu(top: Route, onClose: () -> Unit) {
    val c = engage
    val known = known()
    val start = known.start
    val names by c.kit.names.collectAsState()
    fun to(r: Route) { onClose(); c.nav.go(r) }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
        Text(names[c.w.home.id] ?: "Engage", Modifier.padding(12.dp, 10.dp), style = MaterialTheme.typography.titleLarge)
        if (top is Route.Days) CalendarMenu() else {
            val now = top as? Route.Mail
            val sms = when (top) {
                is Route.SmsList -> top
                is Route.SmsTalk, is Route.SmsNew -> c.nav.stack.value.filterIsInstance<Route.SmsList>().lastOrNull() ?: Route.SmsList()
                else -> null
            }
            if (sms != null) {
                MenuTitle("My messages")
                for ((v, name) in SMS_VIEWS) MenuRow(name, null, sms.view == v && sms.label == null) { to(Route.SmsList(v, sms.label)) }
            } else {
                for ((v, name) in VIEWS) MenuRow(name, VIEW_ICONS[v], now?.view == v && now.label == null, if (v == "inbox") start.unreadMail(now?.account) else 0) { to(Route.Mail(v, now?.account)) }
                if (start.accounts.size > 1) {
                    MenuTitle("Accounts")
                    val view = now?.view?.takeIf { it != "drafts" } ?: "inbox"
                    MenuRow("All accounts", Icons.Mails, now != null && now.account == null && now.view != "drafts") { to(Route.Mail(view, null, now?.label)) }
                    for (a in start.accounts) MenuRow(a.name, null, now?.account == a.id, start.unreadMail(a.id), a.color) { to(Route.Mail(view, a.id, now?.label)) }
                }
            }
            if (start.labels.isNotEmpty()) {
                MenuTitle("Labels")
                for ((l, depth) in remember(start.labels) { tree(start.labels) }) MenuRow(l.name, null, if (sms != null) sms.label == l.id else now?.label == l.id, 0, l.color, depth) {
                    to(if (sms != null) Route.SmsList(sms.view, l.id) else Route.Mail("all", now?.account, l.id))
                }
            }
        }
        if (known.spaces.size > 1) SpacesMenu(known)
        HorizontalDivider(Modifier.padding(vertical = 8.dp), color = look.outline)
        MenuRow("Search", Icons.Search, false) { to(Route.Search()) }
        MenuRow("Settings", Icons.Settings, false) { to(Route.Settings()) }
    }
}
/** What is shown can be limited to some spaces. None chosen means all of them. */
@Composable
private fun SpacesMenu(known: Known) {
    val c = engage
    var chosen by remember(known) { mutableStateOf(c.w.selectedSpaces()) }
    MenuTitle("Spaces")
    for ((id, name) in known.spaces) CheckRow(name, chosen.isEmpty() || id in chosen, { on ->
        val now = chosen.ifEmpty { known.spaces.map { it.first } }
        val next = (if (on) now + id else now - id).let { if (it.size == known.spaces.size) emptyList() else it }
        // At least one.
        if (on || now.size > 1) { chosen = next; c.act { w.selectSpaces(next); changedAll() } }
    }, Modifier.padding(horizontal = 8.dp))
}
@Composable
fun MenuRow(name: String, icon: ImageVector?, on: Boolean, n: Int = 0, color: String? = null, depth: Int = 0, about: String? = null, more: (@Composable () -> Unit)? = null, onClick: () -> Unit) =
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small, color = if (on) look.level5 else look.level2, contentColor = look.ink) {
        Row(Modifier.clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(start = (12 + 16 * minOf(depth, 5)).dp, end = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            if (icon != null) Icon(icon, null, Modifier.size(18.dp), tint = look.muted) else Box(Modifier.size(18.dp), Alignment.Center) { ColorDot(color) }
            Column(Modifier.weight(1f)) { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge); if (about != null) Hint(about) }
            if (n > 0) Count(n, Modifier.semantics { contentDescription = "$n unread" }, quiet = true)
            more?.invoke()
        }
    }

private val WHAT = mapOf(
    "account" to "The account", "draft" to "The draft", "draft_file" to "A file of a draft", "thread" to "The conversation", "thread_label" to "A label at a conversation", "message" to "The mail", "label" to "The label", "rule" to "A rule", "sender" to "The sender",
    "calendar" to "The calendar", "calendar_member" to "How a calendar is shown", "event" to "The event", "contact" to "The contact", "contact_value" to "A number or address of a contact", "contact_group" to "The group", "contact_in_group" to "A contact in a group", "sms" to "The SMS",
    "sms_line" to "A phone line", "sms_thread" to "An SMS conversation", "identity" to "A sender address", "preference" to "A setting",
)
/** What an edit was about, e.g. `The draft “Lunch”`. */
fun whatOf(r: Refused): String = (WHAT[r.what] ?: "Something") + (r.name?.trim()?.takeIf { it.isNotEmpty() }?.let { " “${it.take(80)}”" } ?: "")
