package io.twodb.engage.ui

import android.graphics.Color as Rgb
import android.text.Editable
import android.text.InputType
import android.text.Selection
import android.text.TextWatcher
import android.view.Gravity
import android.widget.EditText
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import io.twodb.engage.*
import io.twodb.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** One mail that is being written. */
@Composable
fun WriteScreen(id: String) {
    val c = engage
    var version by remember { mutableIntStateOf(0) }
    val found by produceState<Result<Writing?>?>(c.writing(id)?.let { Result.success(it) }, id, version) { if (value == null || version > 0) { value = null; value = try { Result.success(c.openDraft(id)) } catch (e: BridgeException) { Result.failure(e) } } }
    val f = found
    val x = f?.getOrNull()
    if (x != null) { key(x) { Writer(x) { x.end(); c.forget(x); version++ } }; return }
    Column(Modifier.fillMaxSize()) {
        Head("Draft", onBack = { c.nav.back() })
        when { f == null -> Loading(); f.isFailure -> Empty(f.exceptionOrNull()!!.words, icon = Icons.CircleAlert) { TextButton("Try again", { version++ }) }; else -> Empty("This draft was sent or deleted.", icon = Icons.FileText) }
    }
}

@Composable
private fun Writer(x: Writing, onReload: () -> Unit) {
    val c = engage
    val s by x.state.collectAsState()
    val start = known().start
    val show = rememberShows()
    val d = s.draft
    val scope = rememberCoroutineScope()
    var problem by remember { mutableStateOf<String?>(null) }
    var ask by remember { mutableStateOf<String?>(null) }
    var later by remember { mutableStateOf<Long?>(null) }
    // Once, as only this screen changes them.
    var parts by remember { mutableStateOf(Parts.of(d.html)) }
    // What the editor cannot show stays as it is, below it.
    var fixed by remember { mutableStateOf(parts.text.takeIf { Rich.read(it) == null }) }
    val typed = remember { mutableStateMapOf<String, String>() }
    val left by rememberUpdatedState { c.scope.launchCatching({ c.say("The draft is not saved: ${it.words}") }) { x.close() } }
    // Whatever way this goes away, nothing that was written is lost.
    DisposableEffect(x) { onDispose { if (c.nav.stack.value.none { it == Route.Write(x.id) }) left() } }
    fun write(p: Parts) { parts = p; x.change { it.copy(html = p.html) } }
    fun send(at: Long?, sure: Boolean = false) {
        problem = null
        // An address that was typed but not finished counts too.
        for ((field, text) in typed.toMap()) { val more = readPeople(text); if (more.isNotEmpty()) x.change { it.put(field, withoutDoubles(it.get(field) + more)) } }
        typed.clear()
        x.wrong()?.let { problem = it; return }
        if (d.subject.isBlank() && !sure) { later = at; ask = "subject"; return }
        c.scope.launchCatching({ problem = it.words }) {
            val sent = x.send(at)
            c.nav.forget(Route.Write(x.id))
            val undo = "Undo" to { c.act { ask<Draft>("engage.draft.undo", "id" to js(x.id)); c.nav.go(Route.Write(x.id)) }; Unit }
            c.say(if (at != null) "It is sent ${show.full(at)}." else if ((start.preference?.undo_seconds ?: 10) > 0 || c.store.sync.value.problem != null) "The mail is being sent." else "The mail was sent.", undo.takeIf { at != null || (start.preference?.undo_seconds ?: 10) > 0 })
            if (sent.send_at == null) c.store.syncNow()
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { all -> if (all.isNotEmpty()) c.scope.launch { x.attach(all) } }
    val stuck = s.saving == Saving.Elsewhere
    Column(Modifier.fillMaxSize().imePadding()) {
        Head(d.subject.ifBlank { "New mail" }, onBack = { c.nav.back() }, about = s.saving.label.ifEmpty { null }) {
            if (!x.locked) {
                IconButton("Attach files", Icons.Paperclip, { try { pick.launch(arrayOf("*/*")) } catch (_: android.content.ActivityNotFoundException) { problem = "This phone has no app to choose files." } })
                MenuButton("Send later", Icons.Clock, enabled = !s.sending && !stuck) { close -> UsualTimes({ close(); send(it) }, { close(); ask = "when" }) }
                IconButton("Send", Icons.Send, { send(null) }, enabled = !s.sending && !stuck, solid = true)
                MenuButton("More", Icons.EllipsisVertical) { close ->
                    MenuItem("Delete the draft", Icons.Trash2, danger = true) {
                        close()
                        c.act { val back = x.discard(); c.nav.forget(Route.Write(x.id)); c.say("The draft was deleted.", back?.let { "Undo" to { it(); Unit } }) }
                    }
                }
            }
        }
        if (stuck) Column(Modifier.background(look.level3).padding(12.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
            Text(if (s.problemCode == "engage.draft_changed") "This draft was changed on another device" else "This draft was sent or deleted on another device", style = MaterialTheme.typography.titleSmall)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton("Keep what is here", { scope.launchCatching({ problem = it.words }) { val new = x.keepMine(); if (new !== x) c.nav.forget(Route.Write(x.id)) } }, kind = Kind.Secondary)
                TextButton("Take the other one", onReload, kind = Kind.Secondary)
            }
        }
        (problem ?: s.problem)?.let { Text(it, Modifier.fillMaxWidth().background(look.level3).padding(16.dp, 10.dp).semantics { liveRegion = LiveRegionMode.Assertive }, look.danger, style = MaterialTheme.typography.bodyMedium) }
        if (x.locked) {
            Banner(if (d.state == "queued") "It is sent ${d.send_at?.let(show::full) ?: "soon"}." else if (d.state == "sending") "It is being sent right now." else "It was sent.", icon = Icons.Send, action = if (d.state != "queued") null else "Change it" to { scope.launchCatching({ problem = it.words }) { c.store.tell("engage.draft.undo", "id" to js(x.id)); onReload() } })
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(12.dp)) { MailFrame(d.html, "Text of the mail") }
            return@Column
        }
        var focused by remember { mutableStateOf<EditText?>(null) }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            if (d.problem != null && s.saving == Saving.Same) Banner((if (d.state == "unsure") "It is not known whether this was sent. " else "") + d.problem, icon = Icons.CircleAlert, danger = true)
            val senders = start.accounts.flatMap { a -> listOf(Triple(a.id to (null as String?), wholeName(Person(a.name, a.address)), a.signature)) + start.identities.filter { it.account_id == a.id }.map { Triple(a.id to it.id as String?, wholeName(Person(it.name, it.address)), it.signature ?: a.signature) } }
            if (senders.size > 1) ChooseRow("From", senders.map { it.first to it.second }, d.account_id to d.identity_id, { v ->
                parts = parts.copy(signature = senders.first { it.first == v }.third)
                x.change { it.copy(account_id = v.first, identity_id = v.second, html = parts.html) }
            }, Modifier.padding(horizontal = 14.dp))
            // A new mail begins with the people.
            val first = remember { d.recipients.isEmpty() && d.subject.isEmpty() }
            var more by rememberKept { d.cc.isNotEmpty() || d.bcc.isNotEmpty() }
            for ((field, label) in listOf("recipients" to "To", "cc" to "Cc", "bcc" to "Bcc")) if (field == "recipients" || more) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    PeopleField(label, d.get(field), { p -> x.change { it.put(field, p) } }, typed[field].orEmpty(), { t -> if (t.isEmpty()) typed.remove(field) else typed[field] = t }, Modifier.weight(1f), field == "recipients" && first)
                    if (!more) TextButton("Cc, Bcc", { more = true }, kind = Kind.Ghost)
                }
                HorizontalDivider(color = look.outline)
            }
            BasicTextField(
                d.subject, { t -> x.change { it.copy(subject = t.replace('\n', ' ').take(1000)) } }, Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 14.dp).semantics { contentDescription = "Subject" }, textStyle = MaterialTheme.typography.bodyLarge.copy(look.ink), cursorBrush = SolidColor(look.ionDeep),
                keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Next), decorationBox = { inner -> Box { if (d.subject.isEmpty()) Text("Subject", Modifier.clearAndSetSemantics {}, look.muted); inner() } },
            )
            HorizontalDivider(color = look.outline)
            RichField(if (fixed == null) parts.text else "", "Text", { t -> write(parts.copy(text = t + fixed.orEmpty())) }, { focused = it }, Modifier.padding(horizontal = 14.dp, vertical = 8.dp))
            Column(Modifier.padding(14.dp), Arrangement.spacedBy(10.dp)) {
                fixed?.let { f ->
                    Hint("This part was written elsewhere and cannot be changed here.")
                    MailFrame(f, "Text of the mail", Modifier.clip(MaterialTheme.shapes.small))
                    TextButton("Leave it out", { fixed = null; write(parts.copy(text = parts.text.removeSuffix(f))) }, kind = Kind.Ghost, icon = Icons.X)
                }
                for (f in s.files) if (f.row.content_id == null || f.error != null) FileCard(f.row.name, f.row.kind, f.row.size, busy = f.busy, error = f.error) {
                    if (f.error != null) IconButton("Try ${f.row.name} again", Icons.RotateCw, { c.scope.launch { x.again(f) } })
                    IconButton("Remove ${f.row.name}", Icons.X, { c.act { x.remove(f) } })
                }
                if (!isEmptyHtml(parts.signature)) MailFrame(parts.signature, "Signature", Modifier.clip(MaterialTheme.shapes.small))
                if (parts.quote.isNotEmpty()) {
                    var open by rememberKept { d.kind == "forward" }
                    TextButton(if (d.kind == "forward") "The mail that is forwarded" else "The mail that is answered", { open = !open }, Modifier.semantics { stateDescription = if (open) "Shown" else "Hidden" }, Kind.Ghost, Icons.ChevronDown)
                    if (open) {
                        val about = rememberLive(emptyList(), d.about) { d.about?.let { m -> s.files.filter { it.row.content_id != null } to m } }
                        MailFrame(parts.quote, "Earlier mail", Modifier.clip(MaterialTheme.shapes.small)) { a -> about.data?.let { (files, m) -> c.pictureOf(Message(m), files.mapNotNull { f -> f.row.copy_of?.let { Attachment(m, it, f.row.name, f.row.kind, f.row.size, f.row.content_id) } }, a, false) } }
                        TextButton("Leave it out", { write(parts.copy(quote = "")) }, kind = Kind.Ghost, icon = Icons.X)
                    }
                }
            }
        }
        focused?.let { FormatBar(it) } ?: Spacer(Modifier.navigationBarsPadding())
    }
    if (ask == "when") WhenDialog("Send later", "Send then", { ask = null }) { send(it) }
    if (ask == "subject") AlertDialog({ ask = null }, { TextButton("Send", { ask = null; send(later, true) }) }, dismissButton = { TextButton("Cancel", { ask = null }, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text("Send it without a subject?") }, text = { Text("People may not notice it.") })
}
private fun Draft.get(field: String) = when (field) { "cc" -> cc; "bcc" -> bcc; else -> recipients }
private fun Draft.put(field: String, p: List<Person>) = when (field) { "cc" -> copy(cc = p); "bcc" -> copy(bcc = p); else -> copy(recipients = p) }

/** The people a mail goes to, with suggestions while typing. */
@Composable
fun PeopleField(label: String, people: List<Person>, onChange: (List<Person>) -> Unit, text: String, onText: (String) -> Unit, modifier: Modifier = Modifier, first: Boolean = false) {
    val c = engage
    val focus = remember { FocusRequester() }
    if (first) LaunchedEffect(Unit) { focus.requestFocus() }
    val found by produceState("" to emptyList<Person>(), text) { val t = text.trim(); if (t.isEmpty()) { value = "" to emptyList(); return@produceState }; delay(150); value = try { t to c.store.ask<List<Person>>("engage.sender.suggest", "text" to js(t)) } catch (_: BridgeException) { t to emptyList() } }
    fun add(more: List<Person>) { onChange(withoutDoubles(people + more)); onText("") }
    Column(modifier) {
        FlowRow(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp), Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.clearAndSetSemantics {}.padding(vertical = 12.dp), look.muted)
            people.forEachIndexed { i, p ->
                val wrong = !isAddress(p.address)
                InputChip(false, { onChange(people.filterIndexed { n, _ -> n != i }) }, { Text(nameOf(p), color = if (wrong) look.danger else look.ink, maxLines = 1, overflow = TextOverflow.Ellipsis) }, Modifier.widthIn(max = 260.dp).semantics { contentDescription = "Remove ${wholeName(p)}" + if (wrong) ", this is no address" else "" }, trailingIcon = { Icon(Icons.X, null, Modifier.size(14.dp)) })
            }
            BasicTextField(
                text, { t -> if (t.endsWith(',') || t.endsWith(';') || t.contains('\n')) { val p = readPeople(t); if (p.isEmpty()) onText("") else if (p.all { isAddress(it.address) } || !t.endsWith(' ')) add(p) else onText(t) } else onText(t) },
                Modifier.weight(1f).widthIn(min = 120.dp).padding(vertical = 14.dp).focusRequester(focus).semantics { contentDescription = label }.onFocusChanged { if (!it.isFocused && text.isNotBlank() && readPeople(text).all { p -> isAddress(p.address) }) add(readPeople(text)) },
                textStyle = MaterialTheme.typography.bodyLarge.copy(look.ink), cursorBrush = SolidColor(look.ionDeep), singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next), keyboardActions = KeyboardActions { if (text.isNotBlank()) add(readPeople(text)) else defaultKeyboardAction(ImeAction.Next) },
            )
        }
        for (p in suggested(found.second, found.first, text, people).take(6)) Row(Modifier.fillMaxWidth().background(look.level3).clickable(role = Role.Button) { add(listOf(p)) }.heightIn(min = 52.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Avatar(nameOf(p), null, size = 28.dp)
            Column { Text(nameOf(p), maxLines = 1, overflow = TextOverflow.Ellipsis); if (p.name.isNotBlank()) Hint(p.address) }
        }
    }
}

/** Formatted text. [text] is only what it begins with, or if something else has changed it. */
@Composable
fun RichField(text: String, label: String, onChange: (String) -> Unit, onFocus: (EditText?) -> Unit, modifier: Modifier = Modifier) {
    val (ink, muted, accent) = Triple(look.ink.toArgb(), look.muted.toArgb(), look.ionDeep.toArgb())
    val tell by rememberUpdatedState(onChange)
    val focus by rememberUpdatedState(onFocus)
    Rich.margin = with(LocalDensity.current) { 26.dp.roundToPx() }
    AndroidView(
        { context ->
            RichEdit(context).apply {
                setBackgroundColor(Rgb.TRANSPARENT)
                setPadding(0, 0, 0, 0)
                gravity = Gravity.TOP or Gravity.START
                minLines = 6
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
                textSize = 16f
                hint = "Write something"
                contentDescription = label
                setText(Rich.read(text) ?: "")
                changed = { tell(Rich.html(it)) }
                setOnFocusChangeListener { _, on -> focus(if (on) this else null) }
            }
        },
        modifier.fillMaxWidth(),
    ) { v -> v.setTextColor(ink); v.setHintTextColor(muted); v.setLinkTextColor(accent) }
}
/** Keeps the marks of the lines right while the user types. */
class RichEdit(context: android.content.Context) : EditText(context) {
    var changed: (Editable) -> Unit = {}
    private var busy = false
    /** What the next letters get, chosen without a selection. */
    val next = mutableStateSetOf<Style>()
    private var chosen = false
    var at by mutableIntStateOf(0)
    init {
        addTextChangedListener(object : TextWatcher {
            private var from = 0
            private var more = 0
            private var line = false
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
                // Enter in an empty line of a list.
                line = after == count + 1 || count == 0 && after == 1
            }
            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) { from = start; more = count - before }
            override fun afterTextChanged(s: Editable) {
                if (busy) return
                busy = true
                if (line && more == 1 && from < s.length && s[from] == '\n' && (from == 0 || s[from - 1] == '\n') && Rich.endList(s, from)) s.delete(from, from + 1)
                else if (more > 0 && chosen) { val to = minOf(s.length, from + more); for (x in Style.entries) if (Rich.has(s, from, to, x) != (x in next)) Rich.toggle(s, from, to, x) }
                if (more > 1) Rich.onlyKnown(s)
                Rich.tidy(s)
                busy = false
                changed(s)
                at++
            }
        })
    }
    override fun onSelectionChanged(from: Int, to: Int) { super.onSelectionChanged(from, to); @Suppress("UNNECESSARY_SAFE_CALL") if (next != null && !busy) { chosen = false; next.clear(); next.addAll(Style.entries.filter { Rich.has(text, from, to, it) }); at++ } }
    fun toggle(s: Style) {
        if (selectionStart == selectionEnd) { if (!next.remove(s)) next.add(s); chosen = true; at++; return }
        Rich.toggle(text, selectionStart, selectionEnd, s)
        if (!next.remove(s)) next.add(s)
        changed(text); at++
    }
    fun toggle(b: Block) { Rich.toggle(text, selectionStart, selectionEnd, b); changed(text); at++ }
}
@Composable
private fun FormatBar(e: EditText) {
    val r = e as RichEdit
    var link by remember { mutableStateOf<Pair<Int, Int>?>(null) }
    r.at.let { }
    @Composable fun one(name: String, icon: androidx.compose.ui.graphics.vector.ImageVector, on: Boolean, run: () -> Unit) = IconButton(name, icon, run, Modifier.semantics { toggleableState = androidx.compose.ui.state.ToggleableState(on) }, tint = if (on) look.ionDeep else look.ink)
    val block = Rich.lines(r.text).firstOrNull { r.selectionStart in it.first..it.second }?.let { Rich.blockAt(r.text, it.first, it.second) }
    Row(Modifier.fillMaxWidth().background(look.level3).horizontalScroll(rememberScrollState()).navigationBarsPadding().semantics { contentDescription = "Format" }) {
        one("Bold", Icons.Bold, Style.Bold in r.next) { r.toggle(Style.Bold) }
        one("Italic", Icons.Italic, Style.Italic in r.next) { r.toggle(Style.Italic) }
        one("Underline", Icons.Underline, Style.Underline in r.next) { r.toggle(Style.Underline) }
        one("List", Icons.List, block == Block.Bullet) { r.toggle(Block.Bullet) }
        one("Numbered list", Icons.ListOrdered, block == Block.Number) { r.toggle(Block.Number) }
        one("Link", Icons.Link, Rich.linkAt(r.text, r.selectionStart, r.selectionEnd) != null) { link = r.selectionStart to r.selectionEnd }
        one("Without format", Icons.Eraser, false) { Rich.plain(r.text, r.selectionStart, r.selectionEnd); r.changed(r.text); r.at++ }
    }
    link?.let { (a, b) ->
        var address by remember { mutableStateOf(Rich.linkAt(r.text, a, b)?.url.orEmpty()) }
        FormDialog("Link", "OK", { link = null }, run = { val to = minOf(b, r.text.length); Rich.link(r.text, minOf(a, to), to, address); Selection.setSelection(r.text, minOf(maxOf(a, b), r.text.length)); r.changed(r.text) }) { Field(address, { address = it }, "Address", placeholder = "https://", keyboard = KeyboardType.Uri) }
    }
}
