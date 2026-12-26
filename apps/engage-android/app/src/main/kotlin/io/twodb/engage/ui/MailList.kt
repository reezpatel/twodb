package io.twodb.engage.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.kit.*
import org.jsoup.Jsoup

/** `/mail/<view>` */
@Composable
fun MailScreen(r: Route.Mail) {
    val c = engage
    val start = known().start
    val pages = rememberPages(r, keyOf = { t: ThreadInfo -> t.thread.id }) { after, count ->
        ask<ThreadPage>("engage.thread.list", "view" to js(r.view), "accounts" to js(listOfNotNull(r.account)), "label" to js(r.label), "unread_only" to js(r.unread), "after" to js(after), "count" to js(count)).let { it.threads to it.next }
    }
    val s by pages.state.collectAsState()
    var picked by rememberKept(r.path) { emptySet<String>() }
    val chosen = s.all.filter { it.thread.id in picked }
    val account = start.accounts.firstOrNull { it.id == r.account }
    val name = if (r.label != null) start.labels.firstOrNull { it.id == r.label }?.name ?: "Label" else VIEWS.getValue(r.view)
    val done = { picked = emptySet() }
    androidx.activity.compose.BackHandler(chosen.isNotEmpty(), done)
    var looking by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        if (chosen.isNotEmpty()) SelectionHead(chosen.size, done, { picked = if (chosen.size == s.all.size) emptySet() else s.all.map { it.thread.id }.toSet() }) { ThreadButtons(chosen, onMoved = done) }
        else Head(if (account != null) "$name, ${account.name}" else name, face = { IconButton("Menu", Icons.Menu, LocalMenu.current) }) {
            IconButton("Only unread", Icons.Filter, { c.nav.replace(r.copy(unread = !r.unread)) }, Modifier.semantics { toggleableState = androidx.compose.ui.state.ToggleableState(r.unread) }, tint = if (r.unread) look.ionDeep else look.ink)
            IconButton("Search everything", Icons.Search, { c.nav.go(Route.Search()) })
        }
        AskBanner()
        AccountWarnings(if (account != null) listOf(account) else start.accounts)
        Box(Modifier.weight(1f)) {
            if (start.accounts.isEmpty()) NoAccounts() else PullToRefreshBox(looking, { looking = true; c.act { try { look(r.account) } finally { looking = false } } }, Modifier.fillMaxSize()) {
                PagesList(pages, Area.Mail, Modifier.semantics { contentDescription = name }, empty = { Empty(if (r.unread) "Nothing unread" else "Nothing here", icon = Icons.Inbox) }) { all ->
                    items(all, { it.thread.id }) { t ->
                        val on = t.thread.id in picked
                        val pick = { picked = if (on) picked - t.thread.id else picked + t.thread.id }
                        SwipingThread(t, chosen.isEmpty(), Modifier.animateItem()) { ThreadRow(t, { if (picked.isEmpty()) c.nav.go(Route.Conversation(t.thread.id)) else pick() }, on, pick) }
                    }
                }
            }
            if (chosen.isEmpty() && start.accounts.isNotEmpty()) RoundButton("Write", Icons.Pencil, Modifier.align(Alignment.BottomEnd)) { c.write() }
        }
    }
}
@Composable
fun RoundButton(name: String, icon: ImageVector, modifier: Modifier = Modifier, onClick: () -> Unit) =
    ExtendedFloatingActionButton({ Text(name) }, { Icon(icon, null, Modifier.size(20.dp)) }, onClick, modifier.padding(16.dp).semantics { contentDescription = name }, containerColor = look.ink, contentColor = look.paper)
@Composable
fun SelectionHead(n: Int, onClose: () -> Unit, onAll: (() -> Unit)?, actions: @Composable RowScope.() -> Unit) = Column {
    Head("$n selected", face = { IconButton("Select nothing", Icons.X, onClose) }) { if (onAll != null) TextButton("All", onAll, kind = Kind.Ghost, modifier = Modifier.semantics { contentDescription = "Select all that are shown" }) }
    Row(Modifier.fillMaxWidth().background(look.level3), Arrangement.SpaceEvenly) { actions() }
}

@Composable
private fun SwipingThread(t: ThreadInfo, on: Boolean, modifier: Modifier, content: @Composable () -> Unit) {
    val c = engage
    val p = known().start.preference
    var snooze by remember { mutableStateOf(false) }
    val all = listOf(t)
    fun swipe(what: String): Swipe? = when (what) {
        "archive" -> if (t.thread.place == "inbox") Swipe("Archive", Icons.Archive, true) { c.archive(all) } else Swipe("Move to the inbox", Icons.Inbox, true) { c.inbox(all) }
        "trash" -> if (t.thread.place == "trash") null else Swipe("Trash", Icons.Trash2, true) { c.trash(all) }
        "snooze" -> Swipe("Snooze", Icons.Clock, false) { snooze = true }
        "read" -> Swipe(if (t.unread) "Mark as read" else "Mark as unread", if (t.unread) Icons.MailOpen else Icons.Mail, false) { c.read(all, t.unread) }
        "star" -> Swipe(if (t.thread.starred) "Remove the star" else "Star", Icons.Star, false) { c.star(all) }
        else -> null
    }
    val (left, right) = swipe(p?.swipe_left ?: "archive") to swipe(p?.swipe_right ?: "read")
    // For those who cannot swipe.
    val actions = listOfNotNull(left, right).map { s -> CustomAccessibilityAction(s.label) { s.run(); true } }
    SwipeRow(left.takeIf { on }, right.takeIf { on }, modifier.semantics { customActions = actions }, content)
    if (snooze) SnoozeDialog(all) { snooze = false }
}
/** The usual times as a dialog, after a swipe. */
@Composable
private fun SnoozeDialog(all: List<ThreadInfo>, onClose: () -> Unit) {
    val c = engage
    val show = rememberShows()
    var other by remember { mutableStateOf(false) }
    if (other) WhenDialog("Snooze until", "Snooze", onClose) { c.snooze(all, it, show.full(it)) }
    else AlertDialog(onClose, { TextButton("Cancel", onClose, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text("Back in the inbox", style = MaterialTheme.typography.titleLarge) }, text = { Column { UsualTimes({ c.snooze(all, it, show.full(it)); onClose() }, { other = true }) } })
}

/** One conversation as a line of a list. */
@Composable
fun ThreadRow(t: ThreadInfo, onOpen: () -> Unit, selected: Boolean = false, onSelect: (() -> Unit)? = null) {
    val c = engage
    val start = known().start
    val h = t.thread
    val snoozed = t.snoozed()
    val account = if (start.accounts.size > 1) start.accounts.firstOrNull { it.id == h.account_id } else null
    val names = h.people.joinToString(", ", transform = ::nameOf).ifEmpty { "Nobody" }
    Row(
        Modifier.fillMaxWidth().background(if (selected) look.ionDeep.copy(alpha = .18f) else look.paper).combinedClickable(role = Role.Button, onLongClick = onSelect, onLongClickLabel = "Select", onClick = onOpen)
            .semantics { if (t.unread) stateDescription = "Unread"; if (onSelect != null) this.selected = selected }.heightIn(min = 72.dp).padding(start = 8.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(Modifier.size(48.dp).then(if (onSelect == null) Modifier else Modifier.clearAndSetSemantics {}.clip(MaterialTheme.shapes.small).clickable(onClickLabel = "Select", onClick = onSelect)), Alignment.Center) {
            if (selected) Box(Modifier.size(40.dp).clip(androidx.compose.foundation.shape.CircleShape).background(look.ink), Alignment.Center) { Icon(Icons.Check, null, Modifier.size(20.dp), tint = look.paper) } else Avatar(nameOf(h.people.firstOrNull() ?: Person()), null)
        }
        Column(Modifier.weight(1f).padding(start = 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (t.unread) Box(Modifier.size(8.dp).background(look.ionDeep, androidx.compose.foundation.shape.CircleShape))
                Text(names, Modifier.weight(1f, false), fontWeight = FontWeight(if (t.unread) 600 else 400), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (h.messages > 1) Text("${h.messages}", Modifier.semantics { contentDescription = "${h.messages} mails" }, look.muted, style = MaterialTheme.typography.bodySmall)
            }
            Text(h.subject.ifBlank { "No subject" }, fontWeight = FontWeight(if (t.unread) 500 else 400), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (h.snippet.isNotBlank()) Text(h.snippet, color = look.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val labels = start.labels.filter { it.id in t.labels }
            if (labels.isNotEmpty()) FlowRow(Modifier.padding(top = 3.dp), Arrangement.spacedBy(4.dp), Arrangement.spacedBy(3.dp)) { labels.take(3).forEach { LabelTag(it) } }
        }
        Column(horizontalAlignment = Alignment.End) {
            Row(Modifier.padding(end = 14.dp), Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
                if (h.has_files) Mark(Icons.Paperclip, "With files")
                if (h.muted) Mark(Icons.BellOff, "Muted")
                if (snoozed) Mark(Icons.Clock, "Snoozed until")
                if (account != null) ColorDot(account.color, Modifier.semantics { contentDescription = account.name })
                Text(rememberShows().short(if (snoozed) h.snoozed_until!! else h.last_at), color = if (t.unread) look.ink else look.muted, style = MaterialTheme.typography.bodySmall)
            }
            IconButton(if (h.starred) "Remove the star" else "Star", Icons.Star, { c.star(listOf(t)) }, tint = if (h.starred) look.warning else look.muted.copy(alpha = .6f))
        }
    }
}
@Composable fun Mark(icon: ImageVector, label: String) = Icon(icon, label, Modifier.size(14.dp), tint = look.muted)

/** The buttons for one or many conversations. */
@Composable
fun ThreadButtons(all: List<ThreadInfo>, onMoved: () -> Unit, onUnread: () -> Unit = onMoved, more: (@Composable ColumnScope.(close: () -> Unit) -> Unit)? = null) {
    val c = engage
    val show = rememberShows()
    val labels = tree(known().start.labels)
    var ask by remember { mutableStateOf(false) }
    val inInbox = all.all { it.thread.place == "inbox" }
    val unread = all.any { it.unread }
    val muted = all.all { it.thread.muted }
    fun gone(work: () -> Unit) { work(); onMoved() }
    if (inInbox) IconButton("Archive", Icons.Archive, { gone { c.archive(all) } }) else IconButton("Move to the inbox", Icons.Inbox, { gone { c.inbox(all) } })
    IconButton("Trash", Icons.Trash2, { gone { c.trash(all) } }, enabled = !all.all { it.thread.place == "trash" })
    IconButton(if (unread) "Mark as read" else "Mark as unread", if (unread) Icons.MailOpen else Icons.Mail, { c.read(all, unread); if (!unread) onUnread() })
    MenuButton("Snooze", Icons.Clock) { close ->
        MenuTitle("Back in the inbox")
        UsualTimes({ close(); gone { c.snooze(all, it, show.full(it)) } }, { close(); ask = true })
        if (all.all { it.snoozed() }) MenuItem("Now") { close(); gone { c.snooze(all, null) } }
    }
    MenuButton("Labels", Icons.Tag) { close ->
        MenuTitle(if (labels.isEmpty()) "No labels yet. Add them in the settings." else "Labels")
        for ((l, depth) in labels) { val on = all.all { l.id in it.labels }; MenuItem("\u2003".repeat(depth) + l.name, checked = on) { close(); c.change(all, if (on) Patch(remove = listOf(l.id)) else Patch(add = listOf(l.id)), if (on) "“${l.name}” removed" else "“${l.name}” added") } }
    }
    MenuButton("More", Icons.EllipsisVertical) { close ->
        if (!all.all { it.thread.place == "spam" }) MenuItem("Spam", Icons.OctagonAlert) { close(); gone { c.spam(all) } }
        MenuItem(if (all.all { it.thread.starred }) "Remove the star" else "Star", Icons.Star) { close(); c.star(all) }
        MenuItem(if (muted) "No longer mute" else "Mute", if (muted) Icons.Bell else Icons.BellOff) { close(); c.mute(all, !muted) }
        if (labels.isNotEmpty()) { HorizontalDivider(color = look.outline); MenuTitle("Move to"); for ((l, depth) in labels) MenuItem("\u2003".repeat(depth) + l.name) { close(); gone { c.change(all, Patch(place = "archive", add = listOf(l.id)), "Moved to “${l.name}”") } } }
        if (more != null) { HorizontalDivider(color = look.outline); more(close) }
    }
    if (ask) WhenDialog("Snooze until", "Snooze", { ask = false }) { gone { c.snooze(all, it, show.full(it)) } }
}

private val STATES = mapOf("queued" to "Waits to be sent", "sending" to "Is being sent", "failed" to "Was not sent", "unsure" to "It is not known whether it was sent")
/** What was begun, waits, or could not be sent. */
@Composable
fun DraftsScreen() {
    val c = engage
    val show = rememberShows()
    val drafts = rememberLive(listOf(Area.Mail)) { ask<List<DraftDetails>>("engage.draft.list") }
    val open by c.open.collectAsState()
    Column(Modifier.fillMaxSize()) {
        Head("Drafts", face = { IconButton("Menu", Icons.Menu, LocalMenu.current) }) { IconButton("Search everything", Icons.Search, { c.nav.go(Route.Search()) }) }
        Loaded(drafts) { all ->
            // What could not be saved when it was closed is only here.
            val states = open.mapValues { (id, x) -> key(id) { x.state.collectAsState().value } }
            val waiting = states.filterValues { it.saving == Saving.Failed || it.saving == Saving.Elsewhere }
            fun help(d: Draft) = d.state == "failed" || d.state == "unsure"
            val sorted = (waiting.keys.map { open.getValue(it).draft } + all.map { it.draft }.filter { it.id !in waiting }).sortedWith(compareByDescending<Draft> { it.id in waiting }.thenByDescending(::help).thenByDescending { it.edited_at })
            if (sorted.isEmpty()) Empty("No drafts", Modifier.padding(top = 48.dp), Icons.FileText)
            else androidx.compose.foundation.lazy.LazyColumn(Modifier.fillMaxSize()) {
                items(sorted, { it.id }) { d ->
                    val what = waiting[d.id]?.let { "Not saved: ${it.problem ?: Writing.ELSEWHERE}" } ?: STATES[d.state]?.let { it + (d.problem?.let { p -> ": $p" } ?: "") } ?: plainText(Parts.of(d.html).text)
                    OpenRow(
                        (d.recipients + d.cc + d.bcc).joinToString(", ", transform = ::nameOf).ifEmpty { "Nobody yet" }, { c.nav.go(Route.Write(d.id)) }, text = listOf(d.subject.ifBlank { "No subject" }, what).filter { it.isNotBlank() }.joinToString("\n"), lines = 2,
                        time = (d.send_at ?: d.edited_at).takeIf { it > 0 }?.let(show::short), isNew = help(d) || d.id in waiting,
                    )
                }
            }
        }
    }
}
fun plainText(html: String): String = Jsoup.parse(html.replace(Regex("</(p|div|li)>|<br>"), "$0 ")).body().text().trim()
