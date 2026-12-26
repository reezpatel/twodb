package io.twodb.cord.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*

const val HOUR = 3_600_000L
/** 1 January 9999. */
const val ALWAYS = 253_370_764_800_000L
val MUTES: List<Pair<String, () -> Long>> = listOf("8 hours" to { System.currentTimeMillis() + 8 * HOUR }, "A week" to { System.currentTimeMillis() + 7 * 24 * HOUR }, "Always" to { ALWAYS })

enum class Filter { All, Unread, Groups, Archive }
/** Pinned first, then the latest. A search looks at all of them, also in the archive. */
fun shownChats(all: Collection<ChatInfo>, filter: Filter, word: String, title: (ChatInfo) -> String): List<ChatInfo> {
    val w = word.trim().lowercase()
    fun begins(name: String) = name.lowercase().split(Regex("\\s+")).let { parts -> parts.indices.any { parts.drop(it).joinToString(" ").startsWith(w) } }
    return all.filter { c ->
        if (w.isNotEmpty()) begins(title(c))
        else (c.mine?.archived == true) == (filter == Filter.Archive) && when (filter) { Filter.Unread -> c.isNew; Filter.Groups -> c.group; else -> true }
    }.sortedWith(inList)
}

/** All chats, the latest first. */
@Composable
fun ChatList() {
    val c = cord
    val known by c.store.known.collectAsState()
    var filter by rememberSaveable { mutableStateOf(Filter.All) }
    var text by rememberSaveable { mutableStateOf("") }
    var clearing by rememberSaveable { mutableStateOf<String?>(null) }
    val now = rememberNow()
    val archived = known.chats.values.count { it.mine?.archived == true }
    val shown = remember(known, filter, text) { shownChats(known.chats.values, filter, text) { title(it, c.store.me, known) } }
    Column(Modifier.fillMaxSize()) {
        Head("Chats") {
            IconButton("Starred messages", Icons.Star, { c.nav.go(Route.Starred) })
            IconButton("Search messages", Icons.Search, { c.nav.go(Route.Search()) })
            IconButton("New chat", Icons.MessageSquarePlus, { c.nav.go(Route.NewChat) })
        }
        AskForNotifications()
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
            item("find") {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(4.dp)) {
                    SearchField(text, { text = it }, "Find a chat", "Find a chat") { shown.firstOrNull()?.let { text = ""; c.nav.go(Route.Talk(Place(it.id))) } }
                    if (text.isBlank()) Chips("Which chats", listOf(Filter.All to "All", Filter.Unread to "Unread", Filter.Groups to "Groups") + if (archived > 0 || filter == Filter.Archive) listOf(Filter.Archive to "Archive ${archived.takeIf { it > 0 } ?: ""}".trim()) else emptyList(), filter, { filter = it })
                }
            }
            items(shown, { it.id }) { ChatRow(it, now, Modifier.animateItem()) { clearing = it.id } }
            if (text.isNotBlank()) item("search") { OpenRow("Search messages for “${text.trim()}”", { c.nav.go(Route.Search(text.trim())) }, media = { Icon(Icons.Search, null, Modifier.size(20.dp), tint = look.muted) }) }
            else if (shown.isEmpty()) item("nothing") { Nothing(known, filter) }
        }
    }
    clearing?.let { id -> ClearDialog(id) { clearing = null } }
}
@Composable
private fun Nothing(known: Known, filter: Filter) {
    val nav = cord.nav
    when {
        !known.ready -> known.error?.let { Empty(it, icon = Icons.CircleAlert) } ?: Loading()
        filter == Filter.Unread -> Empty("Everything is read")
        filter == Filter.Groups -> Empty("No groups yet") { TextButton("New group", { nav.go(Route.NewGroup()) }) }
        filter == Filter.Archive -> Empty("The archive is empty", icon = Icons.Archive)
        else -> Empty("No chats yet", icon = Icons.MessagesSquare, text = "Write to anybody in this workspace.") { TextButton("New chat", { nav.go(Route.NewChat) }, icon = Icons.MessageSquarePlus) }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChatRow(chat: ChatInfo, now: Long, modifier: Modifier, onClear: () -> Unit) {
    val c = cord
    val me = c.store.me
    val known by c.store.known.collectAsState()
    val typing by c.store.typing.collectAsState()
    val drafts by c.store.drafts.collectAsState()
    val show = rememberShows()
    var menu by remember { mutableStateOf(false) }
    val name = title(chat, me, known)
    val m = chat.last?.message
    val mine = m?.sender_id == me
    val names = typing[chat.id]?.map { c.store.nameOf(it).substringBefore(' ') }
    val draft = drafts[chat.id]?.takeIf { it.text.isNotBlank() || it.files.isNotEmpty() }
    val line = when {
        names != null -> if (chat.group) typingText(names) else "typing…"
        draft != null -> "Draft: ${draft.text.trim().ifEmpty { "files" }}"
        m == null -> if (chat.group) "New group" else "No messages yet"
        m.kind == "notice" -> noticeText(m, me, c.store::nameOf)
        m.kind == "call" && chat.last.call != null -> callText(chat.last.call, me)
        else -> (if (chat.group && !mine) c.store.nameOf(m.sender_id).substringBefore(' ') + ": " else "") + oneLine(chat.last, c.store::nameOf)
    }
    val muted = chat.muted(now)
    val time = m?.let { show.short(it.sent_at, now) }
    val also = listOfNotNull(if (chat.unread > 0) "${chat.unread} new" else if (chat.isNew) "Marked as unread" else null, "mentions you".takeIf { chat.mentioned && chat.unread > 0 }, "muted".takeIf { muted }, "pinned".takeIf { chat.mine?.pinned == true })
    Box(modifier) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 6.dp).clip(RoundedCornerShape(10.dp)).combinedClickable(onLongClickLabel = "Options", onLongClick = { menu = true }) { c.nav.go(Route.Talk(Place(chat.id))) }
                .semantics(true) { contentDescription = (listOf(name) + also).joinToString(", ") }.padding(horizontal = 10.dp, vertical = 9.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            ChatFace(chat, 46.dp, online = true)
            Column(Modifier.weight(1f)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    // The name is said already.
                    Text(name, Modifier.weight(1f, false).clearAndSetSemantics {}, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight(if (chat.isNew) 600 else 500), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    AgentTag(known.people[chat.other(me)])
                    Spacer(Modifier.weight(.01f))
                    if (time != null) Text(time, color = if (chat.isNew) look.ink else look.muted, style = MaterialTheme.typography.bodySmall)
                }
                Row(Modifier.heightIn(min = 22.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                    if (names == null && draft == null && m != null && mine && m.kind in listOf("text", "voice") && !m.deleted) Ticks(sentState(m, chat, known.people))
                    Text(line, Modifier.weight(1f), if (chat.isNew && !muted) look.ink else look.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Row(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                        for (i in listOfNotNull(Icons.Archive.takeIf { chat.mine?.archived == true }, Icons.BellOff.takeIf { muted }, Icons.Pin.takeIf { chat.mine?.pinned == true })) Icon(i, null, Modifier.size(14.dp), tint = look.muted)
                        if (chat.mentioned && chat.unread > 0) Icon(Icons.AtSign, null, Modifier.size(16.dp), tint = look.ionDeep)
                        if (chat.unread > 0) Count(chat.unread, quiet = muted) else if (chat.isNew) Count(0, Modifier.size(12.dp))
                    }
                }
            }
        }
        DropdownMenu(menu, { menu = false }, containerColor = look.level3) { ChatMenu(chat, now, { menu = false }, onClear) }
    }
}
@Composable fun AgentTag(p: Person?) { if (p?.kind == "agent") Tag("Agent") }

/** What one can do with a chat for oneself. */
@Composable
fun ChatMenu(chat: ChatInfo, now: Long, close: () -> Unit, onClear: () -> Unit, info: Boolean = true) {
    val nav = cord.nav
    val doing = rememberDoing()
    var mute by remember { mutableStateOf(false) }
    fun save(change: (Mine) -> Mine) { close(); doing.run { saveMine(chat.id, change) } }
    if (mute) { for ((name, until) in MUTES) MenuItem(name) { save { it.copy(muted_until = until()) } }; return }
    val mine = chat.mine
    val any = chat.last?.message?.number != null
    if (chat.isNew) MenuItem("Mark as read", Icons.CheckCheck) { close(); doing.run { readAll(chat.id) } } else MenuItem("Mark as unread", Icons.CircleDot, enabled = any) { save { it.copy(unread_mark = true) } }
    if (mine?.pinned == true) MenuItem("Unpin", Icons.PinOff) { save { it.copy(pinned = false) } } else MenuItem("Pin", Icons.Pin) { save { it.copy(pinned = true) } }
    if (chat.muted(now)) {
        MenuItem("Unmute", Icons.Bell) { save { it.copy(muted_until = null) } }
        if (chat.group) MenuItem("Still tell me about mentions", Icons.AtSign, checked = mine?.mentions != false) { save { it.copy(mentions = !it.mentions) } }
    } else MenuItem("Mute", Icons.BellOff) { mute = true }
    if (mine?.archived == true) MenuItem("Take out of the archive", Icons.ArchiveRestore) { save { it.copy(archived = false) } } else MenuItem("Archive", Icons.Archive) { save { it.copy(archived = true) } }
    MenuItem("Clear for me", Icons.Eraser, enabled = any) { close(); onClear() }
    if (info) { HorizontalDivider(color = look.outline); MenuItem("About this chat", Icons.Info) { close(); nav.go(Route.Info(chat.id)) } }
}
@Composable
fun ClearDialog(chat: String, onClose: () -> Unit) {
    val store = cord.store
    AskDialog("Clear this chat?", "All messages that are there now disappear for you, on all your devices. The others still have them.", "Clear for me", onClose) { store.clear(chat) }
}
