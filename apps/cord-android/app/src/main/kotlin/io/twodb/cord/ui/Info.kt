package io.twodb.cord.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*

/** A text that is saved when the field is left, or with the key of the keyboard. */
@Composable
fun EditLine(label: String, value: String, onSave: (String) -> Unit, most: Int, required: Boolean = false, lines: Int = 1, placeholder: String? = null) {
    var text by rememberSaveable { mutableStateOf<String?>(null) }
    val focus = LocalFocusManager.current
    val wrong = required && text?.isBlank() == true
    fun save() { val next = text?.trim(); if (next != null && next != value && !wrong) onSave(next); text = null }
    val now by rememberUpdatedState(::save)
    // Also if the screen is left while the keyboard is open.
    DisposableEffect(Unit) { onDispose { now() } }
    Field(
        text ?: value, { text = it.take(most) }, label, Modifier.onFocusChanged { if (!it.isFocused && text != null) save() }, placeholder, lines = lines, error = if (wrong) "It cannot be empty." else null, showLabel = true,
        action = if (lines == 1) ImeAction.Done else ImeAction.Default, onAction = if (lines == 1) ({ save(); focus.clearFocus() }) else null,
    )
}
/** Picks one picture; the user chooses in an app of the system, so no permission is needed. */
@Composable
fun rememberFacePicker(save: suspend Store.(NewFile) -> Unit): () -> Unit {
    val c = cord
    val toasts = LocalToasts.current
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) c.scope.launchCatching({ toasts.say((it as? NoFile)?.reason ?: it.words) }) { val f = c.files.face(uri); try { c.store.save(f) } finally { java.io.File(f.path).delete() } }
    }
    return { try { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) } catch (_: android.content.ActivityNotFoundException) { toasts.say("This phone has no app for it.") } }
}
@Composable
fun FaceButtons(there: Boolean, onPick: () -> Unit, onRemove: () -> Unit) = FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    TextButton(if (there) "Other picture" else "Picture", onPick, kind = Kind.Secondary, icon = Icons.ImagePlus)
    if (there) TextButton("Without picture", onRemove, kind = Kind.Ghost)
}

private enum class Media(val kind: String, val label: String, val none: String) { Pictures("pictures", "Pictures", "No pictures yet"), Files("files", "Files", "No files yet"), Links("links", "Links", "No links yet") }

/** `/chat/:id/info`: what is known about a chat, its files and its settings. */
@Composable
fun InfoScreen(id: String) {
    val c = cord
    val store = c.store
    val known by store.known.collectAsState()
    val chat = known.chats[id]
    if (chat == null) { Column { Head("Chat", onBack = { c.nav.back() }); if (known.ready) Empty("This chat is not there") else Loading() }; return }
    val presence by store.presence.collectAsState()
    val now = rememberNow()
    val show = rememberShows()
    val doing = rememberDoing()
    var ask by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf<String?>(null) }
    var view by remember { mutableStateOf<Attachment?>(null) }
    var kind by rememberSaveable { mutableStateOf(Media.Pictures) }
    val pages = rememberPages(id, kind) { after, count -> media(id, kind.kind, after, count) }
    val found by pages.state.collectAsState()
    val version by store.version.collectAsState()
    LaunchedEffect(pages, version) { pages.reload() }
    val all = remember(found) { found.messages.flatMap { m -> m.attachments.filter { it.isMedia == (kind == Media.Pictures) }.map { it to m.message } } }
    view?.let { Viewer(it, all) { view = null }; return }
    val group = chat.group
    val me = store.me
    val admin = chat.admin(me)
    val title = title(chat, me, known)
    val mine = chat.mine
    val save = rememberSave()
    fun mine(change: (Mine) -> Mine) = doing.run { saveMine(id, change) }

    Column(Modifier.fillMaxSize()) {
        Head(if (group) "About this group" else "About this chat", onBack = { c.nav.back() })
        LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            item("head") { if (group) GroupHead(chat, admin) else Centered(chat, title, known, seenLine(presence[chat.other(me)], show, now)) }
            if (group) {
                item("members") {
                    Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (chat.members.size == 1) "Only you" else "${chat.members.size} members", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
                        TextButton("Add", { c.nav.go(Route.NewGroup(id)) }, kind = Kind.Secondary, icon = Icons.UserPlus)
                    }
                }
                items(chat.members.sortedWith(compareByDescending<Member> { it.admin }.thenBy(String.CASE_INSENSITIVE_ORDER) { store.nameOf(it.user_id) }), { "m " + it.user_id }) { m -> MemberRow(chat, m, known, admin) { removing = m.user_id } }
            }
            item("media") {
                Section("Pictures, files and links", Modifier.padding(top = 8.dp)) { Chips("What to show", Media.entries.map { it to it.label }, kind, { kind = it }) }
            }
            when {
                found.messages.isEmpty() && found.loading -> item("loading") { Loading() }
                found.messages.isEmpty() -> item("none") { Text(found.error ?: kind.none, Modifier.padding(8.dp), look.muted) }
                kind == Media.Pictures -> wall(all.map { it.first }, me, all) { view = it }
                kind == Media.Files -> items(all, { "f " + it.first.id }) { (a, m) ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            FileRow(a, m.sender_id == me)
                            Text("${store.nameOf(m.sender_id)}, ${show.short(m.sent_at, now)}", color = look.muted, style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton("Show in chat", { c.nav.go(Route.to(m)) }, kind = Kind.Ghost)
                    }
                }
                else -> messageRows(found.messages)
            }
            if (found.next != null) item("more") { TextButton("Show more", { pages.more() }, Modifier.fillMaxWidth(), Kind.Secondary) }
            item("mine") {
                Section("For me", Modifier.padding(top = 8.dp)) {
                    TextButton("Search in this chat", { c.nav.go(Route.Search(chat = id)) }, kind = Kind.Secondary, icon = Icons.Search)
                    val muted = chat.muted(now)
                    ChooseRow(
                        "Notifications", listOf<Pair<Int, String>>(-1 to "On") + MUTES.mapIndexed { i, (n) -> i to "Muted: ${n.lowercase()}" }, if (muted) -2 else -1, { i -> mine { it.copy(muted_until = if (i < 0) null else MUTES[i].second()) } },
                        shown = if (!muted) "On" else if (mine!!.muted_until!! >= ALWAYS) "Muted" else "Muted until ${show.full(mine.muted_until!!)}",
                    )
                    if (group && muted) SwitchRow("Still tell me about mentions", mine?.mentions != false, { on -> mine { it.copy(mentions = on) } })
                    SwitchRow("Pinned at the top of the list", mine?.pinned == true, { on -> mine { it.copy(pinned = on) } })
                    SwitchRow("In the archive", mine?.archived == true, { on -> mine { it.copy(archived = on) } })
                    Spacer(Modifier.height(4.dp))
                    TextButton("Clear for me", { ask = "clear" }, kind = Kind.Danger, enabled = chat.last != null)
                    if (group) TextButton("Leave the group", { ask = "leave" }, kind = Kind.Danger, icon = Icons.LogOut)
                    if (group && admin) TextButton("Delete the group for everybody", { ask = "delete" }, kind = Kind.Danger, icon = Icons.Trash2)
                }
            }
        }
    }
    val close = { ask = null }
    when (ask) {
        "clear" -> ClearDialog(id, close)
        "leave" -> AskDialog(
            "Leave $title?", "The chat disappears for you. To come back, a member has to add you." + if (admin && chat.members.size > 1 && chat.members.count { it.admin } == 1) " You are the only admin; somebody else becomes one." else "", "Leave", close,
        ) { store.leave(id); c.nav.forget(id) }
        "delete" -> AskDialog("Delete $title?", "All messages and files are gone for all ${chat.members.size} members. This cannot be undone.", "Delete for everybody", close) { store.deleteChat(id); c.nav.forget(id) }
    }
    removing?.let { u -> AskDialog("Remove ${store.nameOf(u)}?", "The group disappears for them. What they wrote stays.", "Remove", { removing = null }) { store.remove(id, u) } }
}

private fun LazyListScope.wall(media: List<Attachment>, me: String, all: List<Pair<Attachment, Message>>, onOpen: (Attachment) -> Unit) = itemsIndexed(media.chunked(3), { _, row -> "w " + row[0].id }) { i, row ->
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        row.forEachIndexed { k, a -> Tile(a, all[i * 3 + k].second.sender_id == me, 400, Modifier.weight(1f).aspectRatio(1f)) { onOpen(a) } }
        repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
    }
}
@Composable
private fun Centered(chat: ChatInfo, title: String, known: Known, seen: String?) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
    val other = known.people[chat.other(cord.store.me)]
    ChatFace(chat, 96.dp, online = true)
    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
    AgentTag(other)
    if (!other?.about.isNullOrEmpty()) Text(other.about, textAlign = TextAlign.Center)
    if (seen != null) Text(seen, color = look.muted)
}
@Composable
private fun GroupHead(chat: ChatInfo, admin: Boolean) {
    val doing = rememberDoing()
    val g = chat.chat
    // As it is when it is saved, so that nothing else that changed meanwhile is undone.
    fun save(change: (Chat) -> Chat) = doing.run { saveChat(change(known.value.chats[g.id]?.chat ?: g)) }
    val pick = rememberFacePicker { f -> saveChat(known.value.chats[g.id]?.chat ?: g, f) }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
        ChatFace(chat, 96.dp)
        if (admin) {
            FaceButtons(g.picture != null, pick) { save { it.copy(picture = null) } }
            EditLine("Name of the group", g.title, { t -> save { it.copy(title = t) } }, 100, required = true)
            EditLine("About the group", g.about, { t -> save { it.copy(about = t) } }, 2000, lines = 8, placeholder = "What is it about?")
            SwitchRow("Only admins write", g.who_writes == "admins", { on -> save { it.copy(who_writes = if (on) "admins" else "all") } })
        } else {
            Text(g.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
            if (g.about.isNotEmpty()) Text(g.about, textAlign = TextAlign.Center)
        }
    }
}
@Composable
private fun MemberRow(chat: ChatInfo, m: Member, known: Known, admin: Boolean, onRemove: () -> Unit) {
    val c = cord
    val doing = rememberDoing()
    val self = m.user_id == c.store.me
    val name = c.store.nameOf(m.user_id)
    val p = known.people[m.user_id]
    var menu by remember { mutableStateOf(false) }
    OpenRow(if (self) "You" else name, { c.nav.go(if (self) Route.Settings else Route.Who(m.user_id)) }, text = p?.about, media = { Face(m.user_id, 40.dp, online = true) }) {
        if (m.admin) Tag("Admin")
        AgentTag(p)
        if (!self) Box {
            IconButton("Options for $name", Icons.EllipsisVertical, { menu = true })
            DropdownMenu(menu, { menu = false }, containerColor = look.level3) {
                MenuItem("Write to them", Icons.MessageSquare) { menu = false; doing.run { c.nav.go(Route.Talk(Place(direct(m.user_id)))) } }
                if (admin) {
                    MenuItem(if (m.admin) "Not an admin any more" else "Make an admin") { menu = false; doing.run { setAdmin(chat.id, m.user_id, !m.admin) } }
                    MenuItem("Remove from the group", danger = true) { menu = false; onRemove() }
                }
            }
        }
    }
}

/** `/person/:id` */
@Composable
fun PersonScreen(id: String) {
    val c = cord
    val store = c.store
    val known by store.known.collectAsState()
    val presence by store.presence.collectAsState()
    val doing = rememberDoing()
    val p = known.people[id]
    Column(Modifier.fillMaxSize()) {
        Head(p?.name ?: "Person", onBack = { c.nav.back() })
        if (p == null) { if (known.ready) Empty("Nobody has this address") else Loading(); return }
        val groups = known.chats.values.filter { g -> g.group && g.members.any { it.user_id == id } }.sortedByDescending { it.time }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp)) {
            item {
                Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
                    Face(id, 96.dp, online = true)
                    Text(p.name, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
                    AgentTag(p)
                    if (p.about.isNotEmpty()) Text(p.about, textAlign = TextAlign.Center)
                    (if (p.active) seenLine(presence[id], rememberShows(), rememberNow()) else "Not in this workspace any more")?.let { Text(it, color = look.muted) }
                    if (id == store.me) TextButton("Change it", { c.nav.go(Route.Settings) }, kind = Kind.Secondary)
                    else if (p.active) TextButton("Message", { doing.run { c.nav.go(Route.Talk(Place(direct(id)))) } }, icon = Icons.MessageSquare)
                }
            }
            if (groups.isNotEmpty() && id != store.me) {
                item { Text("Groups with both of you", Modifier.padding(top = 20.dp, bottom = 4.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall) }
                items(groups, { it.id }) { g -> OpenRow(g.chat.title, { c.nav.go(Route.Talk(Place(g.id))) }, text = "${g.members.size} members", media = { ChatFace(g, 40.dp) }) }
            }
        }
    }
}
