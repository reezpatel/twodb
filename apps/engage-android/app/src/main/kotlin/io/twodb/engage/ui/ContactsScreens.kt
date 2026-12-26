package io.twodb.engage.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.kit.*
import java.io.File
import java.nio.ByteBuffer

/** Shown among the groups. Ids are longer, so none is the same. */
private const val STARRED = "starred"
@Composable
fun ContactFace(c: ContactRow, size: Dp, modifier: Modifier = Modifier) {
    val picture by rememberPicture(engage.pictures, c.at, "small", with(LocalDensity.current) { size.roundToPx() })
    Avatar(c.name.ifBlank { "?" }, picture, modifier, size)
}

@Composable
fun ContactsScreen() {
    val c = engage
    val start = known().start
    var text by rememberSaveable { mutableStateOf("") }
    var group by rememberSaveable { mutableStateOf("") }
    var picked by rememberKept { emptyList<Contact>() }
    var create by rememberSaveable { mutableStateOf(false) }
    var merge by rememberSaveable { mutableStateOf(false) }
    var ask by rememberSaveable { mutableStateOf("") }
    val here = start.groups.firstOrNull { it.id == group }
    val words = text.trim()
    val pages = rememberPages(words, group, keyOf = { x: Contact -> x.contact.id }) { after, count ->
        ask<ContactPage>("engage.contact.list", "text" to js(words.ifEmpty { null }), "group" to js(group.takeIf { it.isNotEmpty() && it != STARRED }), "starred_only" to js(group == STARRED), "after" to js(after), "count" to js(count)).let { it.contacts to it.next }
    }
    androidx.activity.compose.BackHandler(picked.isNotEmpty()) { picked = emptyList() }
    Column(Modifier.fillMaxSize()) {
        if (picked.isNotEmpty()) Head("${picked.size} selected", face = { IconButton("Select nothing", Icons.X, { picked = emptyList() }) }) { TextButton("Merge", { merge = true }, Modifier.padding(end = 8.dp), enabled = picked.size > 1) }
        else Head("Contacts", face = { IconButton("Menu", Icons.Menu, LocalMenu.current) }) {
            MenuButton("Options for groups", Icons.EllipsisVertical) { close ->
                MenuItem("New group", Icons.Plus) { close(); ask = "new" }
                if (here != null) { MenuItem("Rename “${here.name}”", Icons.Pencil) { close(); ask = "rename" }; MenuItem("Delete “${here.name}”", Icons.Trash2, danger = true) { close(); ask = "delete" } }
            }
        }
        SearchField(text, { text = it }, "Search contacts", "Search contacts", Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
        Chips("Group", listOf("" to "All contacts", STARRED to "Favourites") + start.groups.map { it.id to it.name }, group, { group = it }, Modifier.padding(horizontal = 12.dp))
        PartWarnings(start.accounts, "contacts")
        Box(Modifier.weight(1f)) {
            val google = rememberGoogle()
            val from = start.accounts.firstOrNull { it.provider == "gmail" && !it.contacts && it.state != "removing" }
            PagesList(pages, Area.Contacts, empty = { Empty(if (words.isNotEmpty()) "Nobody found" else "No contacts yet", icon = Icons.Users) { if (from != null && words.isEmpty() && group.isEmpty()) TextButton("Use those of ${from.address}", { google(from, null, null, true) }, kind = Kind.Secondary) } }) { all ->
                items(all, { it.contact.id }) { x ->
                    val on = picked.any { it.contact.id == x.contact.id }
                    val pick = { picked = if (on) picked.filter { it.contact.id != x.contact.id } else picked + x }
                    Row(Modifier.animateItem().fillMaxWidth().background(if (on) look.ionDeep.copy(alpha = .18f) else look.paper).combinedClickable(role = Role.Button, onLongClick = pick, onLongClickLabel = "Select") { if (picked.isEmpty()) c.nav.go(Route.Person(x.contact.id)) else pick() }.semantics { selected = on }.heightIn(min = 64.dp).padding(12.dp, 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        ContactFace(x.contact, 40.dp)
                        Column(Modifier.weight(1f)) {
                            Text(x.contact.name.ifBlank { "Without a name" }, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            (x.values.firstOrNull { it.kind == "email" || it.kind == "phone" }?.value ?: x.contact.company).takeIf { it.isNotBlank() }?.let { Hint(it) }
                        }
                        if (on) Icon(Icons.Check, null, Modifier.size(18.dp)) else if (x.contact.starred) Mark(Icons.Star, "Favourite")
                    }
                }
            }
            if (picked.isEmpty()) RoundButton("New contact", Icons.UserPlus, Modifier.align(Alignment.BottomEnd)) { create = true }
        }
    }
    if (create) EditContact(null, { create = false }) { c.nav.go(Route.Person(it)) }
    if (ask == "new" || ask == "rename" && here != null) TextDialog(if (ask == "new") "New group" else "Rename group", "Name", if (ask == "new") "Create" else "Save", if (ask == "new") "" else here!!.name, { ask = "" }) { name -> c.store.tell("engage.contact.save_group", "group" to row(if (ask == "new") Group(Ids.new(), c.store.me, name) else here!!.copy(name = name))) }
    if (ask == "delete" && here != null) AskDialog("Delete “${here.name}”?", "The people in it stay.", "Delete", { ask = "" }) { c.store.tell("engage.contact.delete_group", "id" to js(here.id)); group = "" }
    if (merge && picked.size > 1) {
        var keep by rememberSaveable { mutableStateOf(picked[0].contact.id) }
        val work = rememberWork()
        AlertDialog({ merge = false }, { TextButton("Merge", { work.go { c.store.tell("engage.contact.merge", "ids" to js(listOf(keep) + picked.map { it.contact.id }.filter { it != keep })); merge = false; picked = emptyList(); c.say("They are one contact now."); c.nav.go(Route.Person(keep)) } }, busy = work.busy) }, dismissButton = { TextButton("Cancel", { merge = false }, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text("Merge ${picked.size} contacts?") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { Text("All addresses, numbers and groups are kept. This cannot be undone."); ChooseRow("The name to keep", picked.map { it.contact.id to it.contact.name }, keep, { keep = it }); work.error?.let { Hint(it, true) } }
        })
    }
}

private fun webOf(v: String) = if (Regex("^https?://.*", RegexOption.IGNORE_CASE).matches(v)) v else if (Regex("^[\\w-]+(\\.[\\w-]+)+(/\\S*)?$").matches(v)) "https://$v" else null
private val KIND = mapOf("email" to "Mail", "phone" to "Phone", "address" to "Address", "web" to "Website")

@Composable
fun PersonScreen(id: String) {
    val c = engage
    val start = known().start
    val show = rememberShows()
    val links = LocalUriHandler.current
    val live = rememberLive(listOf(Area.Contacts), id) { ask<Contact>("engage.contact.get", "id" to js(id)) }
    var open by rememberSaveable { mutableStateOf("") }
    val x = live.data
    Column(Modifier.fillMaxSize()) {
        Head("", onBack = { c.nav.back() }) {
            if (x != null && x.contact.source != "phone") {
                IconButton(if (x.contact.starred) "Remove from favourites" else "Add to favourites", Icons.Star, { c.act { tell("engage.contact.save", "contact" to row(x.copy(contact = x.contact.copy(starred = !x.contact.starred)))) } }, tint = if (x.contact.starred) look.warning else look.ink)
                IconButton("Edit", Icons.Pencil, { open = "edit" })
                IconButton("Delete", Icons.Trash2, { open = "delete" }, tint = look.danger)
            }
        }
        Loaded(live) { p ->
            val r = p.contact
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp), Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    ContactFace(r, 72.dp)
                    Column { Text(r.name.ifBlank { "Without a name" }, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall); listOf(r.job, r.company).filter { it.isNotBlank() }.joinToString(", ").takeIf { it.isNotEmpty() }?.let { Text(it, color = look.muted) } }
                }
                if (r.source == "phone") Hint("From your phone; it can only be read.")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (g in start.groups) if (g.id in p.groups) Tag(g.name) }
                if (p.values.isNotEmpty()) Section("How to reach them") {
                    for (v in p.values) Row(Modifier.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { SelectionContainer { Text(v.value) }; Hint(v.label.ifBlank { KIND[v.kind].orEmpty() }) }
                        when (v.kind) {
                            "email" -> IconButton("Write to ${v.value}", Icons.Mail, { c.write(Start(listOf(Person(r.name, v.value)))) })
                            "phone" -> { IconButton("Call ${v.value}", Icons.Phone, { links.openUri("tel:" + Uri.encode(v.plain.ifEmpty { v.value })) }); if (hasSms()) IconButton("Send an SMS to ${v.value}", Icons.MessageSquare, { c.nav.go(Route.SmsNew(v.plain.ifEmpty { v.value })) }) }
                            "address" -> IconButton("Show ${v.value} on a map", Icons.MapPin, { links.openUri("geo:0,0?q=" + Uri.encode(v.value.replace('\n', ' '))) })
                            "web" -> webOf(v.value)?.let { a -> TextButton("Open", { links.openUri(a) }, kind = Kind.Ghost) }
                        }
                    }
                }
                if (r.birthday != null || r.notes.isNotBlank()) Section("More") { if (r.birthday != null) Text("Birthday: ${r.birthday}"); if (r.notes.isNotBlank()) SelectionContainer { LinkedText(r.notes) } }
                Section("Everything with ${r.first_name.ifBlank { r.name.ifBlank { "this contact" } }}") {
                    val reach = p.values.filter { it.kind == "email" || it.kind == "phone" }.map { it.plain.ifEmpty { it.value } }.distinct().take(5)
                    if (reach.isEmpty()) Hint("Add an address or a number to see mails, events and messages.")
                    for (t in reach) key(t) { Reached(t, reach.size > 1) }
                }
                Hint("Changed ${show.full(r.edited_at)}")
            }
            if (open == "edit") EditContact(p, { open = "" }) {}
            if (open == "delete") AskDialog("Delete ${r.name}?", if (r.account_id != null) "It is also deleted at the provider. Mails and messages stay." else "Mails and messages with this person stay.", "Delete", { open = "" }) { c.store.tell("engage.contact.delete", "id" to js(r.id)); c.nav.forget(Route.Person(r.id)); c.say("The contact was deleted.") }
        }
    }
}
/** Mails, events and SMS with somebody. One search for each address, as a search needs all its words. */
@Composable
private fun Reached(text: String, named: Boolean) {
    val c = engage
    val show = rememberShows()
    val found = rememberLive(listOf(Area.Mail, Area.Sms, Area.Calendar), text) { ask<Found>("engage.search", "text" to js(text), "kinds" to js(listOf("mail", "events", "sms")), "after" to js(null as String?), "count" to js(20)) }
    Column {
        if (named) Text(text, style = MaterialTheme.typography.titleSmall)
        Loaded(found) { f ->
            if (f.threads.isEmpty() && f.events.isEmpty() && f.sms.isEmpty()) Hint("Nothing yet.")
            Column {
                for (t in f.threads) ThreadRow(t, { c.nav.go(Route.Conversation(t.thread.id)) })
                for (e in f.events) OpenRow(e.title, { c.nav.go(Route.Days(View.Day, if (e.all_day) utcDay(e.starts_at) else dayAt(e.starts_at, show.zone))) }, text = "Event, ${show.full(e.starts_at)}", media = { Icon(Icons.CalendarDays, null, Modifier.size(20.dp)) })
                for (s in f.sms) OpenRow(s.body, { c.nav.go(Route.SmsTalk(s.thread_id)) }, text = "SMS, ${show.full(s.at)}", media = { Icon(Icons.MessageSquare, null, Modifier.size(20.dp)) })
            }
        }
    }
}

private fun plain(kind: String, v: String) = if (kind == "phone") v.filter { it.isDigit() || it == '+' } else v.trim().lowercase()
@Composable
fun EditContact(x: Contact?, onClose: () -> Unit, onSaved: (String) -> Unit) {
    val c = engage
    val start = known().start
    val id = rememberSaveable { x?.contact?.id ?: Ids.new() }
    fun new(kind: String) = ContactValue(id, Ids.new(), kind)
    var r by rememberKept { x?.contact?.let { if (it.first_name.isEmpty() && it.last_name.isEmpty()) it.copy(last_name = it.name) else it } ?: ContactRow(id, c.store.me) }
    var values by rememberKept { x?.values ?: listOf(new("email"), new("phone")) }
    var groups by rememberKept { x?.groups.orEmpty() }
    var picture by rememberSaveable { mutableStateOf<String?>(null) }
    var noPicture by rememberSaveable { mutableStateOf(false) }
    val name = "${r.first_name} ${r.last_name}".trim().ifEmpty { r.company.trim() }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { u -> if (u != null) c.act { val f = c.files.take(u, 10_000_000); if (!isPicture(f.kind)) { File(f.path).delete(); throw NoFile("JPEG, PNG, WebP or GIF, up to 10 MB") }; picture = f.path + "\n" + f.kind; noPicture = false } }
    FormDialog(if (x != null) "Edit contact" else "New contact", if (x != null) "Save" else "Create", onClose, name.isNotEmpty(), run = {
        val kept = values.filter { it.value.isNotBlank() }.map { it.copy(value = it.value.trim(), label = it.label.trim(), plain = plain(it.kind, it.value)) }
        val row = r.copy(name = name, first_name = r.first_name.trim(), last_name = r.last_name.trim(), company = r.company.trim(), job = r.job.trim(), source = x?.contact?.source ?: if (r.account_id != null) "account" else "twodb", photo = if (noPicture) null else r.photo, edited_at = System.currentTimeMillis())
        c.store.tell("engage.contact.save", "contact" to row(Contact(row, kept, groups)))
        picture?.split('\n')?.let { (path, kind) -> c.store.tell("engage.device.photo", "contact" to js(id), "kind" to js(kind), files = listOf(FileToSend("", path))); File(path).delete() }
        c.say(if (x != null) "Saved." else "The contact was added.")
        onSaved(id)
    }) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            val chosen by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, picture) { value = picture?.let { p -> kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { try { Pictures.decode(ByteBuffer.wrap(File(p.substringBefore('\n')).readBytes()), 256)?.asImageBitmap() } catch (_: java.io.IOException) { null } } } }
            if (picture != null) Avatar(name, chosen, size = 64.dp) else ContactFace(if (noPicture) r.copy(photo = null) else r, 64.dp)
            Column { TextButton("Choose a photo", { try { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) } catch (_: android.content.ActivityNotFoundException) { c.say("This phone has no app to choose a picture.") } }, kind = Kind.Secondary); if (picture != null || r.photo != null && !noPicture) TextButton("No photo", { picture = null; noPicture = true }, kind = Kind.Ghost) }
        }
        Field(r.first_name, { r = r.copy(first_name = it) }, "First name", showLabel = true)
        Field(r.last_name, { r = r.copy(last_name = it) }, "Last name", showLabel = true)
        Field(r.company, { r = r.copy(company = it) }, "Company", showLabel = true)
        Field(r.job, { r = r.copy(job = it) }, "Job", showLabel = true)
        Text("How to reach them", style = MaterialTheme.typography.titleSmall)
        values.forEachIndexed { i, v ->
            key(v.id) {
                fun put(n: ContactValue) { values = values.map { if (it.id == v.id) n else it } }
                Column(Modifier.background(look.level3, MaterialTheme.shapes.small).padding(10.dp), Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) { Chips("Kind ${i + 1}", KIND.toList(), v.kind, { put(v.copy(kind = it)) }, Modifier.weight(1f)); IconButton("Remove value ${i + 1}", Icons.X, { values = values - v }) }
                    Field(v.value, { put(v.copy(value = it)) }, KIND.getValue(v.kind), showLabel = true, lines = if (v.kind == "address") 3 else 1, keyboard = when (v.kind) { "phone" -> KeyboardType.Phone; "email" -> KeyboardType.Email; "web" -> KeyboardType.Uri; else -> KeyboardType.Text })
                    Field(v.label, { put(v.copy(label = it)) }, "Label", placeholder = "Work", showLabel = true)
                }
            }
        }
        TextButton("Another", { values = values + new("email") }, kind = Kind.Ghost, icon = Icons.Plus)
        if (start.groups.isNotEmpty()) { Text("Groups", style = MaterialTheme.typography.titleSmall); for (g in start.groups) CheckRow(g.name, g.id in groups, { on -> groups = if (on) groups + g.id else groups - g.id }) }
        val wrongDay = r.birthday != null && !Regex("(\\d{4}|-)-\\d\\d-\\d\\d").matches(r.birthday!!)
        Field(r.birthday.orEmpty(), { r = r.copy(birthday = it.trim().ifEmpty { null }) }, "Birthday", placeholder = "1990-05-31", showLabel = true, error = if (wrongDay) "Such as 1990-05-31, or --05-31 without the year." else null)
        Field(r.notes, { r = r.copy(notes = it) }, "Notes", showLabel = true, lines = 8)
        val also = start.accounts.filter { it.contacts }
        if (x == null && also.isNotEmpty()) ChooseRow("Keep it", listOf<Pair<String?, String>>(null to "In TwoDB") + also.map { it.id to "Also in ${it.address}" }, r.account_id, { r = r.copy(account_id = it) }, hint = "It cannot be moved later.")
    }
}
