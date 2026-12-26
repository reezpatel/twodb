package io.twodb.cord.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.activity.compose.BackHandler
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.twodb.cord.*
import io.twodb.kit.*

/** What can be done with one message, in the words of the web. */
@Composable
fun MessageMenu(
    info: MessageInfo, talk: Talk, chat: ChatInfo, writes: Boolean, onClose: () -> Unit, onMore: () -> Unit, onForward: () -> Unit, onDelete: () -> Unit, onDetails: () -> Unit, actions: Actions, onCopy: () -> Unit, onEdit: () -> Unit,
) {
    val me = cord.store.me
    val m = info.message
    val mine = m.sender_id == me
    val written = m.kind == "text" || m.kind == "voice"
    val pinned = chat.pins.any { it.id == m.id }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(true), containerColor = look.level3) {
        fun then(work: () -> Unit): () -> Unit = { onClose(); work() }
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                for (e in QUICK) {
                    val on = info.reactions.any { it.user_id == me && it.emoji == e }
                    Box(
                        Modifier.weight(1f, false).size(48.dp).clip(CircleShape).background(if (on) look.ionDeep.copy(alpha = .25f) else look.level3).clickable(role = Role.Button, onClickLabel = if (on) "Take it back" else "React", onClick = then { actions.react(info, e) }).semantics { contentDescription = e; selected = on },
                        contentAlignment = Alignment.Center,
                    ) { Text(e, fontSize = 24.sp, lineHeight = 30.sp) }
                }
                IconButton("More emoji", Icons.SmilePlus, onMore)
            }
            if (writes) MenuItem("Quote", Icons.Reply, onClick = then { actions.quote(info) })
            if (talk.place.thread == null) MenuItem("Reply in thread", Icons.MessagesSquare, onClick = then { actions.thread(info) })
            if (written) MenuItem("Forward", Icons.Forward, onClick = then(onForward))
            if (m.text.isNotEmpty()) MenuItem("Copy the text", Icons.Copy, onClick = then(onCopy))
            MenuItem(if (info.starred) "Take the star away" else "Star", if (info.starred) Icons.StarOff else Icons.Star, onClick = then { talk.change { star(m.id, !info.starred) } })
            // The server knows a message by its number, so one that is not there yet cannot be pinned.
            if (writes && m.number != null) MenuItem(if (pinned) "Unpin for everybody" else "Pin for everybody", if (pinned) Icons.PinOff else Icons.Pin, onClick = then { talk.change { pin(m.id, !pinned) } })
            if (written) MenuItem("Select", Icons.CircleCheck, onClick = then { talk.select(m.id) })
            MenuItem("Details", Icons.Info, onClick = onDetails)
            if (mine && m.kind == "text") MenuItem("Edit", Icons.Pencil, onClick = then(onEdit))
            if (written && (mine || chat.admin(me))) { HorizontalDivider(color = look.outline); MenuItem("Delete for everybody", Icons.Trash2, danger = true, onClick = onDelete) }
            Spacer(Modifier.height(12.dp))
        }
    }
}

@Composable
fun DeleteDialog(messages: List<MessageInfo>, onClose: () -> Unit, onDone: () -> Unit) {
    val store = cord.store
    AskDialog(if (messages.size == 1) "Delete this message?" else "Delete ${messages.size} messages?", "The text and the files are gone for everybody. The others still see that there was a message.", "Delete for everybody", onClose) {
        for (m in messages) if (!m.message.deleted) store.delete(m.message.id)
        onDone()
    }
}

/** When it was sent, who has read it, and who gave which reaction. */
@Composable
fun DetailsDialog(info: MessageInfo, chat: ChatInfo, onClose: () -> Unit) {
    val store = cord.store
    val known by store.known.collectAsState()
    val show = rememberShows()
    val m = info.message
    val mine = m.sender_id == store.me && m.kind != "call"
    val others = chat.members.filter { it.user_id != store.me && known.people[it.user_id]?.kind != "agent" }
    var failed by remember { mutableStateOf(false) }
    val receipts by produceState<List<Receipt>?>(null, m.id, chat.receipts) { if (mine) try { value = store.receipts(m.id) } catch (_: BridgeException) { failed = true } }
    val what = "From ${if (m.sender_id == store.me) "you" else store.nameOf(m.sender_id)}, ${show.full(m.sent_at)}" + (m.edited_at?.let { ". Changed ${show.full(it)}" } ?: "")
    AlertDialog(
        onClose, { TextButton("Close", onClose, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text("Details", style = MaterialTheme.typography.titleLarge) },
        text = {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                item { Text(what, style = MaterialTheme.typography.bodyMedium) }
                if (mine && others.isNotEmpty()) {
                    item { Text("Who has it", Modifier.padding(top = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall) }
                    val r = receipts
                    val number = m.number
                    if (number == null) item { Text(Sent.Waiting.label, color = look.muted) }
                    else if (r == null) item { Text(if (failed) "It could not be loaded." else "Loading…", color = look.muted) }
                    else items(others) { o ->
                        val far = r.firstOrNull { it.user_id == o.user_id }
                        val state = if ((far?.read ?: 0) >= number) Sent.Read else if ((far?.delivered ?: 0) >= number) Sent.Arrived else Sent.Sent
                        Small(o.user_id, store.nameOf(o.user_id)) { Tag(state.label, strong = state == Sent.Read) }
                    }
                    item { Text("Whoever has switched this off is never shown as having read it.", color = look.muted, style = MaterialTheme.typography.bodySmall) }
                }
                if (info.reactions.isNotEmpty()) {
                    item { Text("Reactions", Modifier.padding(top = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall) }
                    items(info.reactions) { Small(it.user_id, if (it.user_id == store.me) "You" else store.nameOf(it.user_id)) { Text(it.emoji, fontSize = 20.sp) } }
                }
            }
        },
    )
}
@Composable
private fun Small(id: String, name: String, end: @Composable () -> Unit) = Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).semantics(true) {}, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
    Face(id, 28.dp)
    Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
    end()
}

private const val MOST_CHATS = 10
/** A chat, or somebody with whom there is none yet. */
data class Target(val id: String, val name: String, val chat: ChatInfo? = null, val person: Person? = null)
/** Where the user can write to: chats by time, then the people without one. */
fun targets(known: Known, me: String, text: String): List<Target> {
    val chats = known.chats.values.filter { mayNotWrite(it, me, known) == null }.sortedByDescending { it.time }
    val talked = chats.mapNotNull { it.other(me) }.toSet()
    return (chats.map { Target(it.id, title(it, me, known), chat = it) } + known.others(me).filter { it.id !in talked }.map { Target(it.id, it.name, person = it) }).filter { it.name.contains(text.trim(), ignoreCase = true) }
}
suspend fun Store.chatOf(t: Target) = t.chat?.id ?: direct(t.id)

/** To chats, and to people with whom there is no chat yet. */
@Composable
fun ForwardScreen(messages: List<MessageInfo>, onDone: () -> Unit, onClose: () -> Unit) {
    val c = cord
    val known by c.store.known.collectAsState()
    var text by rememberSaveable { mutableStateOf("") }
    val key = rememberSaveable { Ids.new() }
    var to by remember { mutableStateOf<List<Target>>(emptyList()) }
    val toasts = LocalToasts.current
    val work = rememberWork()
    BackHandler { onClose() }
    Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
        Head(if (messages.size == 1) "Forward the message" else "Forward ${messages.size} messages", about = "To up to $MOST_CHATS chats", onBack = onClose) {
            TextButton("Forward", { work.go { c.store.forward(key, messages.map { it.message.id }, to.map { c.store.chatOf(it) }); toasts.say("Forwarded"); onDone(); onClose() } }, Modifier.padding(end = 8.dp), enabled = to.isNotEmpty(), busy = work.busy)
        }
        work.error?.let { Banner(it, icon = Icons.CircleAlert, danger = true) }
        SearchField(text, { text = it }, "Search chats and people", "Search", Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
        val shown = remember(known, text) { targets(known, c.store.me, text) }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = 12.dp)) {
            items(shown, { it.id }) { t ->
                val on = to.any { it.id == t.id }
                CheckRow(t.name, on, { now -> to = if (now) to + t else to.filter { it.id != t.id } }, enabled = on || to.size < MOST_CHATS, media = { if (t.chat != null) ChatFace(t.chat, 32.dp) else Face(t.id, 32.dp) })
            }
            if (shown.isEmpty()) item { Text("Nothing found", Modifier.padding(12.dp), look.muted) }
        }
    }
}

/** What another app has shared: into which chat. It is written there, and not sent yet. */
@Composable
fun ShareScreen(shared: Shared) {
    val c = cord
    val known by c.store.known.collectAsState()
    var text by rememberSaveable { mutableStateOf("") }
    val toasts = LocalToasts.current
    val close = { c.shared.value = null }
    BackHandler { close() }
    Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
        Head("Send to", onBack = close)
        SearchField(text, { text = it }, "Search chats and people", "Search", Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
        val shown = remember(known, text) { targets(known, c.store.me, text) }
        LazyColumn(Modifier.fillMaxSize()) {
            items(shown, { it.id }) { t ->
                OpenRow(t.name, { c.scope.launchCatching({ toasts.wrong(it) }) { c.take(shared, c.store.chatOf(t)) } }, media = { if (t.chat != null) ChatFace(t.chat, 40.dp) else Face(t.id, 40.dp) })
            }
            if (shown.isEmpty()) item { if (known.ready) Text("Nothing found", Modifier.padding(24.dp), look.muted) else Loading() }
        }
    }
}
