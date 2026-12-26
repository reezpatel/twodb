package io.twodb.cord.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*

private const val MOST = 100
private const val NOTES = "Notes to myself"

/** `/new` */
@Composable
fun NewChatScreen() {
    val c = cord
    val known by c.store.known.collectAsState()
    val doing = rememberDoing()
    var text by rememberSaveable { mutableStateOf("") }
    val others = remember(known) { known.others(c.store.me) }
    val shown = others.filter { it.name.contains(text.trim(), ignoreCase = true) }
    fun open(user: String) = doing.run { c.nav.replace(Route.Talk(Place(direct(user)))) }
    fun notes() = doing.run {
        val there = known.chats.values.firstOrNull { it.group && it.members.size == 1 && it.chat.title == NOTES }
        c.nav.replace(Route.Talk(Place(there?.id ?: group(Ids.new(), NOTES, emptyList()))))
    }
    Column(Modifier.fillMaxSize().imePadding()) {
        Head("New chat", onBack = { c.nav.back() })
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp)) {
            item { SearchField(text, { text = it }, "Find somebody", "Name") { shown.firstOrNull()?.let { open(it.id) } } }
            if (text.isEmpty()) item {
                FlowRow(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
                    TextButton("New group", { c.nav.replace(Route.NewGroup()) }, kind = Kind.Secondary, icon = Icons.UsersRound)
                    TextButton(NOTES, ::notes, kind = Kind.Secondary, icon = Icons.NotebookPen)
                }
            }
            items(shown, { it.id }) { p -> OpenRow(p.name, { open(p.id) }, text = p.about, media = { Face(p.id, 40.dp, online = true) }) { AgentTag(p) } }
            if (shown.isEmpty()) item { if (!known.ready) Loading() else Text(if (others.isNotEmpty()) "Nobody has this name." else "Nobody else is in this workspace yet. Invite somebody in TwoDB.", Modifier.padding(12.dp), look.muted) }
        }
    }
}

/** `/group`, or `/chat/:id/add` to add people to one that is there. */
@Composable
fun GroupScreen(chatId: String?) {
    val c = cord
    val known by c.store.known.collectAsState()
    val chat = chatId?.let { known.chats[it] }
    val id = rememberSaveable { Ids.new() }
    var name by rememberSaveable { mutableStateOf("") }
    var text by rememberSaveable { mutableStateOf("") }
    var chosen by rememberSaveable { mutableStateOf(listOf<String>()) }
    val work = rememberWork()
    val members = chat?.members?.map { it.user_id }?.toSet().orEmpty()
    val free = remember(known, members) { known.others(c.store.me).filter { it.id !in members } }
    val shown = free.filter { it.name.contains(text.trim(), ignoreCase = true) }
    val room = MOST - members.size.coerceAtLeast(1)
    fun submit() = work.go {
        if (chatId != null) { c.store.add(chatId, chosen); c.nav.back() } else c.nav.replace(Route.Talk(Place(c.store.group(id, name.trim(), chosen))))
    }
    Column(Modifier.fillMaxSize().imePadding()) {
        Head(if (chatId != null) "Add members" else "New group", onBack = { c.nav.back() }) {
            TextButton(if (chatId != null) "Add" else "Create", ::submit, Modifier.padding(end = 8.dp), enabled = if (chatId != null) chosen.isNotEmpty() else name.isNotBlank(), busy = work.busy)
        }
        work.error?.let { Banner(it, icon = Icons.CircleAlert, danger = true) }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (chatId == null) item { Field(name, { name = it.take(100) }, "Name", showLabel = true) }
            item { Text("Whoever is added sees all earlier messages.", Modifier.padding(vertical = 4.dp), look.muted, style = MaterialTheme.typography.bodySmall) }
            if (free.size > 6) item { SearchField(text, { text = it }, "Find somebody", "Find somebody") }
            items(shown, { it.id }) { p ->
                val on = p.id in chosen
                CheckRow(p.name, on, { now -> chosen = if (now) chosen + p.id else chosen - p.id }, enabled = on || chosen.size < room, media = { Face(p.id, 32.dp) })
            }
            if (free.isEmpty() && known.ready) item { Text(if (chatId != null) "Everybody is in the group already." else "Nobody else is in this workspace yet.", color = look.muted) }
        }
    }
}
