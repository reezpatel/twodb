package io.twodb.cord.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*
import kotlinx.coroutines.delay

/** `/threads`: all threads the user follows. */
@Composable
fun ThreadsScreen() {
    val c = cord
    val known by c.store.known.collectAsState()
    var unread by rememberSaveable { mutableStateOf(false) }
    val pages = rememberPages(unread) { after, count -> threads(unread, after, count) }
    val show = rememberShows()
    val now = rememberNow()
    fun name(id: String?) = if (id == c.store.me) "you" else c.store.nameOf(id.orEmpty())
    Column(Modifier.fillMaxSize()) {
        Head("Threads")
        Chips("Which threads", listOf(false to "All I follow", true to "Unread"), unread, { unread = it }, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        PagesList(pages, Modifier.weight(1f), empty = { if (unread) Empty("Everything is read") else Empty("No threads yet", icon = Icons.MessagesSquare, text = "Those you begin, write in or are mentioned in are here.") }) { messages ->
            // The unread ones first; the latest is first already.
            items(messages.sortedByDescending { (it.thread?.unread ?: 0) > 0 }, { it.message.id }) { m ->
                val chat = known.chats[m.message.chat_id]
                val t = m.thread
                val where = chat?.let { title(it, c.store.me, known) }
                OpenRow(
                    (if (m.message.sender_id == c.store.me) "You" else c.store.nameOf(m.message.sender_id)) + ": " + oneLine(m, c.store::nameOf), { c.nav.go(Route.Talk(Place(m.message.chat_id, m.message.id))) },
                    text = listOfNotNull(where, if (t != null && t.replies > 0) "${repliesText(t.replies)}, last from ${name(t.people.firstOrNull())}" else "No replies yet").joinToString(" · "),
                    media = chat?.let { { ChatFace(it, 40.dp) } }, time = show.short(t?.last_at?.takeIf { it > 0 } ?: m.message.sent_at, now), isNew = (t?.unread ?: 0) > 0,
                    actions = t?.unread?.takeIf { it > 0 }?.let { { Tag("$it new", strong = true) } },
                )
            }
        }
    }
}

/** `/starred` */
@Composable
fun StarredScreen() {
    val c = cord
    val doing = rememberDoing()
    val pages = rememberPages { after, count -> starred(after, count) }
    Column(Modifier.fillMaxSize()) {
        Head("Starred", onBack = { c.nav.back() })
        PagesList(pages, Modifier.weight(1f), empty = { Empty("Nothing has a star", icon = Icons.Star, text = "Give one to a message to find it again. Only you see it.") }) { messages ->
            messageRows(messages) { m -> IconButton("Take the star away", Icons.StarOff, { doing.run { star(m.message.id, false) } }) }
        }
    }
}

/** `/search?text=..&chat=..&by=..` */
@Composable
fun SearchScreen(route: Route.Search) {
    val c = cord
    val me = c.store.me
    val known by c.store.known.collectAsState()
    var text by rememberSaveable { mutableStateOf(route.text) }
    var chat by rememberSaveable { mutableStateOf(route.chat) }
    var by by rememberSaveable { mutableStateOf(route.by) }
    val asked by produceState(text.trim(), text) { delay(200); value = text.trim() }
    val pages = rememberPages(asked, chat, by) { after, count -> search(asked, chat, by, after, count) }
    val chats = remember(known) { listOf<Pair<String?, String>>(null to "All chats") + known.chats.values.sortedByDescending { it.time }.map { it.id to title(it, me, known) } }
    val people = remember(known) { listOf<Pair<String?, String>>(null to "From anybody", me to "${known.people[me]?.name ?: "You"} (you)") + known.others(me).map { it.id to it.name } }
    Column(Modifier.fillMaxSize().imePadding()) {
        Head("Search", onBack = { c.nav.back() })
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            SearchField(text, { text = it.take(200) }, "Search messages", "Words in messages")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Choose("In which chat", chats, chat) { chat = it }; Choose("From whom", people, by) { by = it } }
        }
        HorizontalDivider(color = look.outline)
        if (asked.isNotEmpty() || by != null) PagesList(pages, Modifier.weight(1f), empty = { Empty("Nothing found", icon = Icons.Search, text = "All words have to be in the message.") }) { messageRows(it) }
        else Empty("Search all messages", icon = Icons.Search, text = "Of all chats you are in, or of one of them.")
    }
}
@Composable
private fun <T> Choose(label: String, options: List<Pair<T, String>>, value: T, onChange: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    TextButton(options.firstOrNull { it.first == value }?.second ?: options[0].second, { open = true }, kind = Kind.Secondary, icon = Icons.ChevronDown)
    if (open) ChooseDialog(label, options, value, { open = false }) { open = false; onChange(it) }
}
