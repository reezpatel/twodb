package io.twodb.engage.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.engage.sms.MmsSend
import io.twodb.engage.sms.SmsState
import io.twodb.engage.sms.smsCount
import io.twodb.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val EngageSession.engageApp get() = app.applicationContext as EngageApp
/** Whether this workspace gets the messages of this phone. */
private fun EngageSession.smsHere() = Choices(app).smsHome == w.home.id
private const val OFFLINE = 5 * MINUTE
fun nameOfLine(l: SmsLine) = l.number.ifEmpty { l.sim }

/** The names of the people behind numbers. The numbers themselves until they are found. */
@Composable
fun rememberNames(numbers: List<String>): String {
    val c = engage
    val version by c.store.version(Area.Contacts).collectAsState()
    return produceState(numbers.joinToString(", ").ifEmpty { "Unknown" }, c, numbers, version) { value = c.names.all(numbers) }.value
}
/** Copies a code, so that the phone does not show it in the clipboard. */
private fun EngageSession.copyCode(code: String) { Notifier.copySecret(app, code); if (android.os.Build.VERSION.SDK_INT < 33) say("The code was copied.") }

/** `/sms` */
@Composable
fun SmsListScreen(r: Route.SmsList) {
    val c = engage
    val start = known().start
    var line by rememberSaveable { mutableStateOf("") }
    val here = line.takeIf { l -> start.lines.any { it.id == l } }.orEmpty()
    var codes by remember { mutableStateOf<Map<String, Sms>>(emptyMap()) }
    var labels by remember { mutableStateOf<Map<String, List<String>>>(emptyMap()) }
    val pages = rememberPages(r.view, here, r.label, keyOf = { t: SmsThread -> t.id }) { after, count ->
        val p = ask<SmsThreadPage>("engage.sms.threads", "view" to js(r.view), "lines" to js(listOfNotNull(here.ifEmpty { null })), "label" to js(r.label), "after" to js(after), "count" to js(count))
        codes = (if (after == null) emptyMap() else codes) + p.codes.associateBy { it.thread_id }
        labels = (if (after == null) emptyMap() else labels) + p.labels.groupBy { it.thread_id }.mapValues { it.value.map { l -> l.label_id } }
        p.threads to p.next
    }
    Column(Modifier.fillMaxSize()) {
        Head(r.label?.let { id -> start.labels.firstOrNull { it.id == id }?.name } ?: "SMS", face = { IconButton("Menu", Icons.Menu, LocalMenu.current) }) { IconButton("Search SMS", Icons.Search, { c.nav.go(Route.Search(kind = "sms")) }) }
        Chips("Messages", SMS_VIEWS.toList(), r.view, { c.nav.replace(Route.SmsList(it)) }, Modifier.padding(horizontal = 12.dp))
        if (start.lines.size > 1) Chips("Line", listOf("" to "All lines") + start.lines.map { it.id to nameOfLine(it) }, here, { line = it }, Modifier.padding(horizontal = 12.dp))
        AskBanner()
        PhoneBanner()
        Box(Modifier.weight(1f)) {
            PagesList(pages, Area.Sms, empty = { Empty("No messages here", icon = Icons.MessageSquare) }) { all ->
                items(all, { it.id }) { t -> SmsLineRow(t, codes[t.id].takeIf { r.view == "codes" }, labels[t.id].orEmpty(), Modifier.animateItem()) }
            }
            RoundButton("New message", Icons.Pencil, Modifier.align(Alignment.BottomEnd)) { c.nav.go(Route.SmsNew()) }
        }
    }
}
/** About the messages of the phone itself: how far they are taken over, or that Android has another app for them now. */
@Composable
fun PhoneBanner() {
    val c = engage
    val s by c.engageApp.sms.state.collectAsState()
    val seen by c.kit.onScreen.collectAsState()
    val words = remember(s, seen) { if (c.smsHere()) wordsOf(s) else null } ?: return
    Banner(words, icon = if (s.role) Icons.Smartphone else Icons.CircleAlert, danger = !s.role, action = if (s.role) null else "Settings" to { c.nav.go(Route.Settings("phone")) })
}
fun wordsOf(s: SmsState): String? = when {
    !s.role -> "Engage is no longer the SMS app of this phone, so it neither gets messages nor sends them. Those that came in are kept."
    s.problem != null -> "The messages of this phone could not be taken over: ${s.problem}"
    s.busy -> "Taking over the messages of this phone, the newest first: %,d of %,d".format(s.done, s.total)
    else -> null
}

@Composable
private fun SmsLineRow(t: SmsThread, code: Sms?, labels: List<String>, modifier: Modifier) {
    val c = engage
    val start = known().start
    val show = rememberShows()
    val names = rememberNames(t.numbers)
    val archive = Swipe(if (t.place == "inbox") "Archive" else "Move to the inbox", if (t.place == "inbox") Icons.Archive else Icons.Inbox, true) { move(c, t, if (t.place == "inbox") "archive" else "inbox") }
    val read = Swipe(if (t.unread) "Mark as read" else "Mark as unread", if (t.unread) Icons.MailOpen else Icons.Mail, false) { c.changeSms(t.id, read = t.unread) }
    SwipeRow(archive, read, modifier.semantics { customActions = listOf(archive, read).map { s -> CustomAccessibilityAction(s.label) { s.run(); true } } }) {
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { c.nav.go(Route.SmsTalk(t.id)) }.semantics { if (t.unread) stateDescription = "Unread" }.heightIn(min = 72.dp).padding(12.dp, 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Avatar(names, null)
            Column(Modifier.weight(1f)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(names, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = androidx.compose.ui.text.font.FontWeight(if (t.unread) 700 else 500), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (t.muted) Mark(Icons.BellOff, "Muted")
                    if (start.lines.size > 1) start.lines.firstOrNull { it.id == t.line_id }?.let { l -> ColorDot(l.color, Modifier.semantics { contentDescription = "Line ${nameOfLine(l)}" }) }
                    Text(show.short(code?.at ?: t.last_at), color = look.muted, style = MaterialTheme.typography.bodySmall)
                }
                Text(code?.body ?: t.snippet, color = if (t.unread) look.ink else look.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val marked = start.labels.filter { it.id in labels }
                if (marked.isNotEmpty()) FlowRow(Modifier.padding(top = 3.dp), Arrangement.spacedBy(4.dp)) { marked.take(3).forEach { LabelTag(it) } }
                code?.code?.let { x -> TextButton("Copy $x", { c.copyCode(x) }, kind = Kind.Secondary, icon = Icons.Copy) }
            }
        }
    }
}
private val MOVED = mapOf("inbox" to "moved to the inbox", "archive" to "archived", "spam" to "marked as spam", "trash" to "moved to the trash")
private fun move(c: EngageSession, t: SmsThread, place: String) {
    c.act {
        change(t.id, place)
        c.say("Conversation ${MOVED[place]}", if (place == t.place) null else "Undo" to { c.act { change(t.id, t.place) } })
    }
}
private suspend fun Store.change(id: String, place: String?, read: Boolean? = null, muted: Boolean? = null, add: List<String> = emptyList(), remove: List<String> = emptyList()) = tell("engage.sms.change", "ids" to js(listOf(id)), "place" to js(place), "read" to js(read), "starred" to js(null as Boolean?), "muted" to js(muted), "add_labels" to js(add), "remove_labels" to js(remove))

/** `/sms/<id>` */
@Composable
fun SmsTalkScreen(id: String) {
    val c = engage
    val start = known().start
    val show = rememberShows()
    var block by rememberSaveable { mutableStateOf(false) }
    var labelsOpen by rememberSaveable { mutableStateOf(false) }
    val thread = rememberLive(listOf(Area.Sms), id) { ask<SmsThreadDetails>("engage.sms.thread", "id" to js(id)) }
    var files by remember(id) { mutableStateOf<Map<String, List<SmsFile>>>(emptyMap()) }
    // The newest first, and shown from below.
    val pages = rememberPages(id, keyOf = { m: Sms -> m.id }) { after, count ->
        val p = ask<SmsPage>("engage.sms.list", "thread" to js(id), "after" to js(after), "count" to js(count))
        files = files + p.files.groupBy { it.sms_id }
        p.messages to p.next
    }
    val t = thread.data?.thread
    val seen by c.kit.onScreen.collectAsState()
    val numbers = t?.numbers.orEmpty()
    // Seen when it is open, and again if something new comes while it is.
    LaunchedEffect(t?.last_in_at, seen) { if (t != null && t.unread && seen) try { c.engageApp.readSms(c.w.home.id, id, t.numbers) } catch (e: BridgeException) { c.say(e.reason) } }
    val names = rememberNames(numbers)
    val line = start.lines.firstOrNull { it.id == t?.line_id }
    fun put(place: String) { t?.let { move(c, it, place) }; c.nav.forget(Route.SmsTalk(id)) }
    Column(Modifier.fillMaxSize().imePadding()) {
        Head(if (t == null) "" else names, about = listOfNotNull(numbers.joinToString(", ").takeIf { it != names && it.isNotEmpty() }, line?.takeIf { start.lines.size > 1 }?.sim).joinToString(" · ").ifEmpty { null }, onBack = { c.nav.back() }) {
            if (t != null) {
                IconButton("Message labels", Icons.Tag, { labelsOpen = true })
                if (numbers.size == 1 && isNumber(numbers[0])) { val links = androidx.compose.ui.platform.LocalUriHandler.current; IconButton("Call ${numbers[0]}", Icons.Phone, { links.openUri("tel:" + android.net.Uri.encode(numbers[0])) }) }
                if (t.place != "inbox") IconButton("Move to the inbox", Icons.Inbox, { put("inbox") }) else IconButton("Archive", Icons.Archive, { put("archive") })
                MenuButton("More", Icons.EllipsisVertical) { close ->
                    MenuItem("Mark as unread", Icons.Mail) { close(); c.changeSms(id, read = false); c.nav.forget(Route.SmsTalk(id)) }
                    MenuItem(if (t.muted) "Notify again" else "Mute", if (t.muted) Icons.Bell else Icons.BellOff) { close(); c.changeSms(id, muted = !t.muted) }
                    if (t.place != "spam") MenuItem("Spam", Icons.OctagonAlert) { close(); put("spam") }
                    if (t.place != "trash") MenuItem("Move to the trash", Icons.Trash2) { close(); put("trash") }
                    MenuItem("Block", Icons.UserRoundX, danger = true) { close(); block = true }
                }
            }
        }
        PhoneBanner()
        Loaded(thread, Modifier.weight(1f)) { found ->
            if (found == null) { Empty("This conversation is gone", Modifier.weight(1f), Icons.MessageSquare); return@Loaded }
            Talk(pages, files, found.thread, line, show, Modifier.weight(1f))
            if (canAnswer(numbers) && line != null) Composer(line.id, numbers, canAttach = c.smsHere() && c.engageApp.sms.simOf(c.w, line.id) != null) {} else Text("This sender cannot be answered.", Modifier.fillMaxWidth().background(look.level3).navigationBarsPadding().padding(16.dp), look.muted, style = MaterialTheme.typography.bodySmall)
        }
    }
    if (labelsOpen && thread.data != null) FormDialog("Message labels", "", { labelsOpen = false }, run = null) {
        val assigned = thread.data!!.labels.map { it.label_id }
        for ((label, depth) in tree(start.labels)) MenuRow("\u2003".repeat(depth) + label.name, null, label.id in assigned, color = label.color) {
            c.act { tell("engage.sms.change", "ids" to js(listOf(id)), "place" to js(null as String?), "read" to js(null as Boolean?), "starred" to js(null as Boolean?), "muted" to js(null as Boolean?), "add_labels" to js(if (label.id !in assigned) listOf(label.id) else emptyList()), "remove_labels" to js(if (label.id in assigned) listOf(label.id) else emptyList())); labelsOpen = false }
        }
    }
    if (block) AskDialog("Block ${numbers.joinToString(", ")}?", "New messages from there go to spam.", "Block", { block = false }) {
        for (n in numbers) c.store.tell("engage.sender.save", "address" to js(n), "blocked" to js(true), "show_images" to js(null as Boolean?))
        c.store.change(id, "spam", true)
        c.nav.forget(Route.SmsTalk(id))
    }
}
@Composable
private fun Talk(pages: Pages<Sms>, files: Map<String, List<SmsFile>>, t: SmsThread, line: SmsLine?, show: Shows, modifier: Modifier) {
    val s by pages.state.collectAsState()
    val version by engage.store.version(Area.Sms).collectAsState()
    val list = rememberLazyListState()
    LaunchedEffect(pages, version) { pages.reload() }
    // A new message is seen if the last one was.
    LaunchedEffect(s.all.firstOrNull()?.id) { if (list.firstVisibleItemIndex <= 1) list.scrollToItem(0) }
    if (s.all.isEmpty()) { if (s.error != null) Empty(s.error!!, modifier, Icons.CircleAlert) else if (s.loading) Loading(modifier) else Empty("No messages here", modifier, Icons.MessageSquare); return }
    LazyColumn(modifier.fillMaxWidth().semantics { contentDescription = "Messages" }, list, PaddingValues(12.dp), reverseLayout = true, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        itemsIndexed(s.all, { _, m -> m.id }) { i, m ->
            Column {
                if (i == s.all.lastIndex || show.day(s.all[i + 1].at) != show.day(m.at)) Text(show.day(show.day(m.at)), Modifier.fillMaxWidth().padding(vertical = 10.dp).semantics { heading() }, look.muted, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium)
                Bubble(m, files[m.id].orEmpty(), line, t.numbers.size > 1, show)
            }
        }
        if (s.next != null) item("more") { Box(Modifier.fillMaxWidth(), Alignment.Center) { TextButton("Show earlier messages", pages::more, kind = Kind.Ghost) } }
    }
}

private val STATES = mapOf("sending" to "Being sent", "sent" to "Sent", "delivered" to "Delivered", "failed" to "Not sent", "unsure" to "Maybe not sent")
@Composable
private fun Bubble(m: Sms, files: List<SmsFile>, line: SmsLine?, group: Boolean, show: Shows) {
    val c = engage
    val mine = m.direction == "out"
    val failed = mine && (m.state == "failed" || m.state == "unsure")
    val waiting = m.state == "queued"
    val save = rememberSave()
    var picture by rememberKept<FileToSave?> { null }
    var menu by remember { mutableStateOf(false) }
    // The same id if the second step fails and it is pressed again.
    val next = rememberSaveable(m.id) { Ids.new() }
    var busy by remember { mutableStateOf(false) }
    fun once(work: suspend Store.() -> Unit) { if (busy) return; busy = true; c.act { try { work() } finally { busy = false } } }
    val online = line != null && System.currentTimeMillis() - line.seen_at < OFFLINE
    val state = if (waiting) (if (online) "Waits for the phone" else "Waits until the phone is connected") else STATES[m.state].orEmpty()
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
        Box {
            Column(
                Modifier.widthIn(max = 320.dp).clip(shape).background(if (mine) look.ionDeep.copy(alpha = if (waiting) .12f else .24f) else look.level3).border(1.dp, if (failed) look.danger else if (mine) androidx.compose.ui.graphics.Color.Transparent else look.outline, shape)
                    .combinedClickable(onLongClick = { menu = true }, onLongClickLabel = "Options for this message", onClickLabel = "Options for this message") { menu = true }.padding(12.dp, 8.dp),
                Arrangement.spacedBy(6.dp),
            ) {
                if (m.body.isNotEmpty()) LinkedText(m.body)
                for (f in files) if (isPicture(f.kind)) Picture(f) { picture = f.toSave() } else TextButton("Save the file (${f.kind.ifEmpty { "unknown kind" }})", { save(f.toSave()) }, kind = Kind.Ghost, icon = Icons.Download)
            }
            DropdownMenu(menu, { menu = false }, containerColor = look.level3) {
                if (m.body.isNotEmpty()) MenuItem("Copy the text", Icons.Copy) { menu = false; copy(c.app, m.body) }
                if (!waiting) MenuItem("Delete the message", Icons.Trash2, danger = true) { menu = false; once { c.deleteSms(m, files.isNotEmpty()) } }
            }
        }
        Text(listOf(if (group && !mine) m.number else "", show.time(m.at), if (mine) state else "", if (failed) m.problem.orEmpty() else "").filter { it.isNotEmpty() }.joinToString(" · "), Modifier.padding(horizontal = 4.dp, vertical = 2.dp), if (failed) look.danger else look.muted, style = MaterialTheme.typography.bodySmall)
        m.code?.let { TextButton("Copy $it", { c.copyCode(it) }, kind = Kind.Secondary, icon = Icons.Copy) }
        if (failed) TextButton("Send again", { once { val thread = if (files.isEmpty()) c.sendSms(next, m.line_id, m.number.split(','), m.body) else c.engageApp.sms.sendMmsAgain(next, m); if (thread != null) c.deleteSms(m, files.isNotEmpty()) } }, kind = Kind.Secondary, busy = busy)
        if (waiting) TextButton("Take back", { once { tell("engage.sms.delete", "id" to js(m.id)) } }, kind = Kind.Secondary, busy = busy)
    }
    picture?.let { f -> PictureDialog(f, { picture = null }) { save(f) } }
}
@Composable
private fun Picture(f: SmsFile, onOpen: () -> Unit) {
    val p by rememberPicture(engage.pictures, FileAt("engage__sms_file", listOf(f.sms_id, f.id), f.file), "large", 1024)
    Box(Modifier.clip(MaterialTheme.shapes.small).clickable(role = Role.Button, onClickLabel = "Open", onClick = onOpen).semantics { contentDescription = "Picture" }.background(look.level4).sizeIn(minWidth = 160.dp, minHeight = 120.dp), Alignment.Center) {
        p?.let { Image(it, null, Modifier.heightIn(max = 320.dp), contentScale = ContentScale.Fit) } ?: Icon(Icons.Image, null, Modifier.size(24.dp), tint = look.muted)
    }
}

/** On the phone with the SIM it goes out at once. Otherwise, the phone of the line sends it. Gives the conversation. */
suspend fun EngageSession.sendSms(id: String, line: String, numbers: List<String>, body: String): String? =
    if (smsHere()) engageApp.sms.send(id, line, numbers, body)
    else store.ask<Sms>("engage.sms.send", "id" to js(id), "line" to js(line), "numbers" to js(numbers), "body" to js(body)).thread_id
/** In Engage, and in the store of the phone if it is one of this phone. */
suspend fun EngageSession.deleteSms(m: Sms, multimedia: Boolean = false) {
    store.tell("engage.sms.delete", "id" to js(m.id))
    val sms = engageApp.sms
    if (smsHere() && sms.state.value.role && sms.simOf(w, m.line_id) != null) withContext(Dispatchers.IO) { sms.phone.delete(m.direction == "in", m.at, m.body, multimedia = multimedia) }
}

@Composable
private fun Composer(line: String, numbers: List<String>, start: String = "", canAttach: Boolean = false, onSent: ((String?) -> Unit)?) {
    val c = engage
    // While the number is being typed, it is no conversation yet.
    val key = if (numbers.isEmpty() || onSent != null && start.isNotEmpty()) "new" else "$line ${numbers.joinToString()}"
    var text by rememberSaveable { mutableStateOf(c.begunSms[key] ?: start) }
    // The same id if it is tried again, so it is never sent twice.
    var id by rememberSaveable { mutableStateOf(Ids.new()) }
    var busy by remember { mutableStateOf(false) }
    var pictures by remember { mutableStateOf<List<Uri>>(emptyList()) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { all -> pictures = (pictures + all).distinct().take(20) }
    val body = text.trim()
    val ready = (body.isNotEmpty() || pictures.isNotEmpty()) && numbers.isNotEmpty() && line.isNotEmpty() && !busy
    val count = smsCount(body)
    fun send() {
        if (!ready) return
        busy = true
        c.act { try {
            val thread = if (pictures.isEmpty()) c.sendSms(id, line, numbers, body) else c.engageApp.sms.sendMms(id, line, numbers, body, pictures)
            id = Ids.new(); text = ""; pictures = emptyList(); c.begunSms.remove(key); onSent?.invoke(thread)
        } finally { busy = false } }
    }
    Column(Modifier.fillMaxWidth().background(look.paper)) {
        HorizontalDivider(color = look.outline)
        Row(Modifier.navigationBarsPadding().padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.Bottom) {
            Column(Modifier.weight(1f)) {
                Field(text, { text = it.take(MOST_SMS); if (text.isEmpty()) c.begunSms.remove(key) else c.begunSms[key] = text }, "Message", placeholder = "Message", lines = 6)
                if (pictures.isNotEmpty()) FlowRow(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(4.dp)) {
                    pictures.forEach { u -> InputChip(true, { pictures -= u }, { Text(c.files.nameOf(u), maxLines = 1, overflow = TextOverflow.Ellipsis) }, Modifier.widthIn(max = 240.dp).semantics { contentDescription = "Remove ${c.files.nameOf(u)}" }, trailingIcon = { Icon(Icons.X, null, Modifier.size(14.dp)) }) }
                    Text("${pictures.size} picture${if (pictures.size == 1) "" else "s"}, at most 1 MiB altogether", Modifier.padding(4.dp), look.muted, style = MaterialTheme.typography.bodySmall)
                }
                if (count > 1) Text("$count SMS", Modifier.padding(4.dp, 2.dp).semantics { liveRegion = LiveRegionMode.Polite }, look.muted, style = MaterialTheme.typography.bodySmall)
            }
            if (canAttach) IconButton("Attach pictures", Icons.Paperclip, { try { pick.launch(MmsSend.KINDS.toTypedArray()) } catch (_: android.content.ActivityNotFoundException) { c.say("This phone has no app to choose pictures.") } })
            IconButton("Send", Icons.Send, ::send, enabled = ready, solid = true)
        }
    }
}

/** Phone numbers out of what was typed, separated by commas. */
fun numbersIn(text: String): List<String> = text.split(',', ';').map { n -> n.filter { it in '0'..'9' || it == '+' } }.filter { Regex("""^\+?\d{3,15}$""").matches(it) }.distinct()
/** `/sms/new` */
@Composable
fun SmsNewScreen(r: Route.SmsNew) {
    val c = engage
    val start = known().start
    val s by c.engageApp.sms.state.collectAsState()
    var number by rememberSaveable { mutableStateOf(r.to) }
    val here = remember(start.lines, s) { if (c.smsHere() && s.role) start.lines.filter { c.engageApp.sms.simOf(c.w, it.id) != null }.map { it.id } else emptyList() }
    fun online(l: SmsLine) = l.id in here || System.currentTimeMillis() - l.seen_at < OFFLINE
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val line = start.lines.firstOrNull { it.id == chosen } ?: start.lines.firstOrNull { it.id in here } ?: start.lines.firstOrNull(::online) ?: start.lines.firstOrNull()
    val numbers = numbersIn(number)
    val wanted = number.substringAfterLast(',').trim()
    val found = rememberLive(listOf(Area.Contacts), wanted) { if (wanted.length < 2) emptyList() else ask<ContactPage>("engage.contact.list", "text" to js(wanted), "group" to js(null as String?), "starred_only" to js(false), "after" to js(null as String?), "count" to js(8)).contacts.flatMap { x -> x.values.filter { it.kind == "phone" }.map { x.contact.name to it.value } } }
    Column(Modifier.fillMaxSize().imePadding()) {
        Head("New message", onBack = { c.nav.back() })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), Arrangement.spacedBy(10.dp)) {
            // Letters as well, to find somebody by the name.
            Field(number, { number = it.take(500) }, "Number or name", showLabel = true, keyboard = KeyboardType.Text, error = if (number.isNotBlank() && numbers.isEmpty() && found.data?.isEmpty() == true) "This is no phone number." else null)
            Hint("With the country code, e.g. +91 98765 43210.")
            for ((name, n) in found.data.orEmpty()) if (numbersIn(n).none { it in numbers }) OpenRow(name, { number = (number.split(',').dropLast(1).map { it.trim() } + n).joinToString(", ") }, text = n, media = { Avatar(name, null, size = 32.dp) })
            if (start.lines.size > 1) ChooseRow("Send with", start.lines.map { it.id to "${it.sim}, ${it.phone}" + if (it.number.isEmpty()) "" else ", ${it.number}" }, line?.id, { chosen = it })
            if (line == null) Banner("No phone is connected yet.", icon = Icons.CircleAlert, action = "Settings" to { c.nav.go(Route.Settings("phone")) })
            else if (!online(line)) Banner("This phone is not connected right now. The message waits for it, for up to 24 hours.", icon = Icons.CircleAlert)
        }
        Composer(line?.id.orEmpty(), numbers, r.text, canAttach = line != null && c.smsHere() && c.engageApp.sms.simOf(c.w, line.id) != null) { thread -> c.nav.replace(if (thread != null) Route.SmsTalk(thread) else Route.SmsList()) }
    }
}
