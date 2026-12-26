package io.twodb.engage.ui

import android.util.Base64
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** One conversation with all its mails. */
@Composable
fun ConversationScreen(id: String) {
    val c = engage
    var older by rememberKept(id) { false }
    val live = rememberLive(listOf(Area.Mail), id, older) { ask<ThreadDetails>("engage.thread.get", "id" to js(id), "older_texts" to js(older)) }
    // While the older texts are read, what is there stays.
    var shown by remember(id) { mutableStateOf<ThreadDetails?>(null) }
    LaunchedEffect(live.data) { live.data?.let { shown = it } }
    val d = live.data ?: shown
    if (d == null) { Column(Modifier.fillMaxSize()) { Head("", onBack = { c.nav.back() }); Loaded(live) {} }; return }
    Opened(d) { older = true }
}
@Composable
private fun Opened(d: ThreadDetails, onOlder: () -> Unit) {
    val c = engage
    val start = known().start
    val show = rememberShows()
    val info = d.info
    val shown = d.messages.filter { !it.trashed }
    val last = shown.lastOrNull() ?: d.messages.lastOrNull()
    // Reading it marks it as read, also when an answer comes in meanwhile. Not again after "unread".
    var seen by rememberKept(info.thread.id) { if (info.unread) 0L else info.thread.last_in_at }
    val visible by c.kit.onScreen.collectAsState()
    LaunchedEffect(info.unread, info.thread.last_in_at, visible) { if (visible && info.unread && seen < info.thread.last_in_at) { seen = info.thread.last_in_at; c.change(listOf(info), Patch(read = true)) } }
    var open by rememberKept(info.thread.id) { setOfNotNull(last?.id) }
    var newest by rememberKept(info.thread.id) { last?.id }
    LaunchedEffect(last?.id) { if (last != null && newest != last.id) { newest = last.id; open = open + last.id } }
    var trash by rememberKept(info.thread.id) { false }
    val trashed = d.messages.filter { it.trashed }
    fun answer(kind: String) { last?.let { c.answer(kind, it, d, show::full) } }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().heightIn(min = 60.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton("Back to the list", Icons.ArrowLeft, { c.nav.back() })
            Spacer(Modifier.weight(1f))
            ThreadButtons(listOf(info), onMoved = { c.nav.back() })
        }
        HorizontalDivider(color = look.outline)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 12.dp), Arrangement.spacedBy(10.dp)) {
            Text(info.thread.subject.ifBlank { "No subject" }, Modifier.padding(horizontal = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            val labels = start.labels.filter { it.id in info.labels }
            if (labels.isNotEmpty() || info.thread.place != "inbox") FlowRow(Modifier.padding(horizontal = 8.dp), Arrangement.spacedBy(6.dp), Arrangement.Center, itemVerticalAlignment = Alignment.CenterVertically) {
                if (info.thread.place != "inbox") Tag(PLACES[info.thread.place] ?: info.thread.place)
                for (l in labels) LabelTag(l) { c.change(listOf(info), Patch(remove = listOf(l.id)), "“${l.name}” removed") }
            }
            @Composable fun one(m: Message) = key(m.id) { MailCard(m, d, m.id in open, if (d.messages.size > 1) ({ open = if (m.id in open) open - m.id else open + m.id }) else null, onOlder) }
            (shown.ifEmpty { d.messages }).forEach { one(it) }
            if (trashed.isNotEmpty() && shown.isNotEmpty()) {
                TextButton(if (trashed.size == 1) "1 mail in the trash" else "${trashed.size} mails in the trash", { trash = !trash }, Modifier.semantics { stateDescription = if (trash) "Shown" else "Hidden" }, Kind.Ghost, Icons.ChevronDown)
                if (trash) trashed.forEach { one(it) }
            }
            for (x in d.drafts) Banner(
                when (x.state) { "queued" -> "An answer is sent ${x.send_at?.let(show::full) ?: "soon"}."; "sending" -> "An answer is being sent."; else -> x.problem ?: "You began an answer ${show.full(x.edited_at)}." },
                icon = Icons.Pencil, danger = x.state == "failed" || x.state == "unsure", action = "Open" to { c.nav.go(Route.Write(x.id)) },
            )
            if (last != null) FlowRow(Modifier.padding(8.dp).navigationBarsPadding(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
                TextButton("Answer", { answer("one") }, kind = Kind.Secondary, icon = Icons.Reply)
                if (last.recipients.size + last.cc.size > 1) TextButton("Answer all", { answer("all") }, kind = Kind.Secondary, icon = Icons.ReplyAll)
                TextButton("Forward", { answer("forward") }, kind = Kind.Secondary, icon = Icons.Forward)
            }
        }
    }
}

@Composable
private fun MailCard(m: Message, d: ThreadDetails, open: Boolean, onToggle: (() -> Unit)?, onOlder: () -> Unit) {
    val c = engage
    val show = rememberShows()
    val mine = known().start.mine
    val save = rememberSave()
    val files = d.attachments.filter { it.message_id == m.id }
    val body = d.bodies.firstOrNull { it.id == m.id }
    var ask by remember { mutableStateOf<String?>(null) }
    val from = if (m.direction == "out") "Me" else nameOf(m.sender)
    val people = (m.recipients + m.cc).joinToString(", ") { if (it.address.lowercase() in mine) "me" else nameOf(it) }.ifEmpty { "nobody" }
    LaunchedEffect(open, body == null) { if (open && body == null) onOlder() }
    fun trash(back: Boolean) { c.act { tell("engage.message.trash", "id" to js(m.id), "back" to js(back)); c.say(if (back) "The mail is out of the trash." else "The mail is in the trash.", "Undo" to { c.act { tell("engage.message.trash", "id" to js(m.id), "back" to js(!back)) } }) } }
    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(look.level3).border(1.dp, look.outline, MaterialTheme.shapes.large)) {
        Row((if (onToggle == null) Modifier else Modifier.clickable(role = Role.Button, onClickLabel = if (open) "Close" else "Open", onClick = onToggle)).heightIn(min = 56.dp).padding(start = 10.dp, top = 6.dp, bottom = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Avatar(from, null, size = 32.dp)
            Column(Modifier.weight(1f)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(from, Modifier.weight(1f, false), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (files.any { it.content_id == null }) Mark(Icons.Paperclip, "With files")
                    if (!open) Hint(show.short(m.at))
                }
                if (open) {
                    Hint((if (m.direction == "in" && m.sender.name.isNotEmpty()) "${m.sender.address} · " else "") + "to $people" + if (m.bcc.isEmpty()) "" else ", hidden: ${m.bcc.joinToString(", ", transform = ::nameOf)}")
                    Hint(show.full(m.at))
                } else Text(m.snippet, color = look.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (open) IconButton("Answer this mail", Icons.Reply, { c.answer("one", m, d, show::full) })
            MenuButton("More for this mail", Icons.EllipsisVertical) { close ->
                val all = answerTo(m, true, mine)
                if (all.recipients.size + all.cc.size > 1) MenuItem("Answer all", Icons.ReplyAll) { close(); c.answer("all", m, d, show::full) }
                MenuItem("Forward", Icons.Forward) { close(); c.answer("forward", m, d, show::full) }
                MenuItem(if (m.trashed) "Take out of the trash" else "Move this mail to the trash", Icons.Trash2) { close(); trash(m.trashed) }
                MenuItem("Save the original", Icons.Download) { close(); save(m.toSave()) }
                if (m.direction == "in") {
                    HorizontalDivider(color = look.outline)
                    if (m.unsubscribe != null) MenuItem("Unsubscribe") { close(); ask = "unsubscribe" }
                    MenuItem("Block ${m.sender.address}", Icons.UserRoundX) { close(); ask = "block" }
                }
            }
        }
        if (open) Column(Modifier.padding(start = 10.dp, end = 10.dp, bottom = 10.dp), Arrangement.spacedBy(10.dp)) { if (body == null) Loading() else MailText(m, body, files) { ask = "unsubscribe" } }
    }
    when (ask) {
        "unsubscribe" -> AskDialog("Unsubscribe?", "${nameOf(m.sender)} learns that you do not want these mails any more. Block a sender you do not know instead.", "Unsubscribe", { ask = null }, danger = false) { c.store.tell("engage.message.unsubscribe", "id" to js(m.id)); c.say("You are unsubscribed.") }
        "block" -> AskDialog("Block ${m.sender.address}?", "New mail from this address goes to spam. You can take it back in the settings, under “Senders”.", "Block", { ask = null }) { c.store.tell("engage.sender.save", "address" to js(m.sender.address), "blocked" to js(true), "show_images" to js(null as Boolean?)); c.say("The sender is blocked.") }
    }
}

@Composable
private fun MailText(m: Message, body: Body, files: List<Attachment>, onUnsubscribe: () -> Unit) {
    val c = engage
    val warning = doubt(m)
    val senders = rememberLive(listOf(Area.Settings), m.sender.address) { ask<List<Sender>>("engage.sender.list") }
    val allowed = senders.data?.any { it.show_images && it.address.equals(m.sender.address, ignoreCase = true) } == true
    var once by rememberKept(m.id) { false }
    var waiting by remember(m.id) { mutableStateOf(false) }
    val internet = once || allowed || m.direction == "out"
    if (warning != null) Banner("Be careful. $warning", icon = Icons.TriangleAlert, danger = true)
    m.invite?.let { InviteBox(it) }
    if (waiting && !internet) Column {
        Hint("Pictures from the internet are not shown. The sender would see that you read this mail.")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton("Show them", { once = true }, kind = Kind.Ghost)
            if (warning == null) TextButton("Always for this sender", { c.act { tell("engage.sender.save", "address" to js(m.sender.address), "show_images" to js(true), "blocked" to js(null as Boolean?)) } }, kind = Kind.Ghost)
        }
    }
    val html = body.html?.takeIf { it.isNotEmpty() }
    if (html == null) SelectionContainer { LinkedText(body.text) }
    // Until it is known whether they may be shown, nothing is asked for.
    else if (senders.ready || senders.error != null) MailFrame(html, "Text of the mail from ${wholeName(m.sender)}", Modifier.clip(MaterialTheme.shapes.small), true, internet, { waiting = it }) { a -> c.pictureOf(m, files, a, internet) }
    else Loading()
    if (body.cut) Hint("This mail is very long. Save the original to see all of it.")
    val others = files.filter { f -> f.content_id == null || html?.contains(plainId(f.content_id)) != true }
    if (others.isNotEmpty()) MailFiles(others)
    if (m.unsubscribe != null && m.direction == "in") TextButton("Unsubscribe", onUnsubscribe, kind = Kind.Ghost)
}
/** One of the pictures in a mail. Those of the internet come through the server, so the sender does not learn who looks. */
suspend fun EngageSession.pictureOf(m: Message, files: List<Attachment>, address: String, internet: Boolean): Picture? = try {
    if (address.startsWith("cid:", ignoreCase = true)) {
        val id = plainId(address.drop(4))
        files.firstOrNull { it.content_id != null && plainId(it.content_id) == id }?.let { f -> withContext(Dispatchers.IO) { Pictures.bytes(w, store.find(f.toSave()), "large") }?.let { Picture(kindOf(it), it) } }
    } else if (internet && Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(address)) store.ask<LoadedImage>("engage.message.image", "message" to js(m.id), "url" to js(address)).let { Picture(plainKind(it.kind), Base64.decode(it.data, Base64.DEFAULT)) } else null
} catch (e: BridgeException) { android.util.Log.i(LOG, "picture of a mail: $e"); null } catch (_: IllegalArgumentException) { null }
/** By its first bytes, as a mail can say anything. */
fun kindOf(b: ByteArray): String {
    fun at(i: Int, vararg x: Int) = b.size >= i + x.size && x.indices.all { b[i + it].toInt() and 0xFF == x[it] }
    return if (at(0, 0x89, 0x50, 0x4E, 0x47)) "image/png" else if (at(0, 0xFF, 0xD8)) "image/jpeg" else if (at(0, 0x47, 0x49, 0x46)) "image/gif" else if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) "image/webp" else "application/octet-stream"
}

/** An invitation that came with a mail. */
@Composable
private fun InviteBox(i: Invite) {
    val c = engage
    val show = rememberShows()
    val event = rememberLive(listOf(Area.Calendar), i.event_id) { if (i.event_id == null || i.cancelled) null else try { ask<Event>("engage.event.get", "id" to js(i.event_id)) } catch (e: BridgeException) { if (e.code == "engage.not_found") null else throw e } }
    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).background(look.level4).padding(12.dp), Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.CalendarDays, null, Modifier.size(20.dp))
            Column(Modifier.weight(1f)) { Text(i.title.ifBlank { "Without a title" }, style = MaterialTheme.typography.titleSmall); Hint(show.full(i.starts_at) + (event.data?.location?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: "")) }
            if (i.cancelled) Tag("Cancelled", strong = true)
        }
        event.data?.let { AnswerButtons(it) }
        TextButton("Show the day", { c.nav.go(Route.Days(View.Day, if (event.data?.all_day == true) utcDay(i.starts_at) else dayAt(i.starts_at, show.zone))) }, kind = Kind.Ghost)
    }
}
/** To answer an invitation, with the answer given so far. */
@Composable
fun AnswerButtons(e: Event) {
    val c = engage
    val mine = known().start.mine
    var busy by remember { mutableStateOf(false) }
    val now = e.guests.firstOrNull { it.person.address.lowercase() in mine }?.answer
    Chips("Your answer", listOf("Yes" to "Yes", "Maybe" to "Maybe", "No" to "No"), now, { a -> if (!busy && a != null) { busy = true; c.act { try { tell("engage.event.answer", "id" to js(e.id), "answer" to js(a), "note" to js(null as String?)); c.say("Your answer was sent.") } finally { busy = false } } } })
}
/** Plain text whose addresses can be pressed. */
@Composable
fun LinkedText(text: String, modifier: Modifier = Modifier) {
    val color = look.ionDeep
    val links = androidx.compose.ui.platform.LocalUriHandler.current
    val shown = remember(text, color) {
        androidx.compose.ui.text.buildAnnotatedString {
            append(text)
            for (m in Regex("""https?://[^\s<>"]+""").findAll(text)) {
                val to = m.value.trimEnd('.', ',', ';', ':', '!', '?', ')', '\'')
                addLink(androidx.compose.ui.text.LinkAnnotation.Clickable(to, androidx.compose.ui.text.TextLinkStyles(androidx.compose.ui.text.SpanStyle(color, textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline))) { links.openUri(to) }, m.range.first, m.range.first + to.length)
            }
        }
    }
    Text(shown, modifier, style = MaterialTheme.typography.bodyLarge)
}
