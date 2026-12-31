package io.twodb.engage.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.engage.contacts.Phonebook
import io.twodb.engage.sms.SmsWork
import io.twodb.kit.*
import java.time.ZoneId

private val ABOUT = mapOf(
    "workspaces" to (Icons.Building2 to "Change, add or leave one"), "phone" to (Icons.Smartphone to "SMS, contacts, battery and space"), "accounts" to (Icons.Mail to "Your mail accounts. Nobody else sees them."), "labels" to (Icons.Tag to "They sort your conversations, like folders."),
    "rules" to (Icons.Filter to "What happens with new mail by itself."), "senders" to (Icons.UserRoundX to "Blocked, and those whose pictures are always shown"), "notifications" to (Icons.Bell to "New mail, SMS and events"), "general" to (Icons.SlidersHorizontal to "Writing, swipes, calendar and phone lines"),
)
/** `/settings` and its pages. */
@Composable
fun SettingsScreen(page: String) {
    val c = engage
    var add by rememberSaveable { mutableStateOf(false) }
    val new = mapOf("accounts" to "Add", "labels" to "New label", "rules" to "New rule")[page]
    Column(Modifier.fillMaxSize()) {
        Head(Route.PAGES[page] ?: "Settings", onBack = { c.nav.back() }) { if (new != null) TextButton(new, { add = true }, Modifier.padding(end = 8.dp), icon = Icons.Plus) }
        Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
            when (page) {
                "workspaces" -> Workspaces(c.kit, { c.nav.go(Route.AddServer) })
                "phone" -> PhonePage()
                "accounts" -> AccountsPage()
                "labels" -> LabelsPage()
                "rules" -> RulesPage(add) { add = false }
                "senders" -> SendersPage()
                "notifications" -> NotificationsPage()
                "general" -> GeneralPage()
                else -> {
                    for ((p, name) in Route.PAGES) ABOUT.getValue(p).let { (icon, about) -> OpenRow(name, { c.nav.go(Route.Settings(p)) }, text = about, media = { Icon(icon, null, Modifier.size(20.dp), tint = look.muted) }) }
                    Text("Engage ${BuildConfig.VERSION_NAME}", Modifier.padding(vertical = 12.dp), look.muted, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
    if (add && page == "accounts") AddAccount { add = false }
    if (add && page == "labels") EditLabel(null) { add = false }
}
@Composable private fun Rowed(content: @Composable RowScope.() -> Unit) = Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically, content)
/** Never two at once, and says so if it does not work. */
@Composable
private fun rememberDo(): (suspend Store.() -> Unit) -> Unit { val c = engage; var busy by remember { mutableStateOf(false) }; return { work -> if (!busy) { busy = true; c.act { try { work() } finally { busy = false } } } } }

//== This phone
private val SPACE = listOf(256 to "256 MB", 1024 to "1 GB", 4096 to "4 GB", 16384 to "16 GB")
@Composable
private fun PhonePage() {
    val c = engage
    val app = c.app.applicationContext as EngageApp
    val known = known()
    val names by c.kit.names.collectAsState()
    val choices = remember { Choices(c.app) }
    val asks = rememberAsks()
    Section("What Android lets Engage do", text = "Engage works without each of them, only without that part.") {
        for (a in asks) Rowed {
            Icon(a.icon, null, Modifier.size(20.dp), tint = look.muted)
            Column(Modifier.weight(1f).padding(vertical = 6.dp)) { Text(a.title, style = MaterialTheme.typography.bodyLarge); Hint(a.why) }
            if (a.given) Tag("Allowed") else TextButton(a.button, a.run, kind = Kind.Secondary)
        }
    }
    if (SmsWork.canHave(c.app)) Section("SMS of this phone") {
        val s by app.sms.state.collectAsState()
        // Nothing of it changes by itself but through this page.
        var turn by remember { mutableIntStateOf(0) }
        val home = remember(turn, s, asks) { choices.smsHome }
        wordsOf(s)?.takeIf { home != null }?.let { Text(it, color = if (s.role && s.problem == null) look.ink else look.danger) }
        if (s.busy && s.role && home != null) LinearProgressIndicator({ s.done.toFloat() / s.total }, Modifier.fillMaxWidth().semantics { contentDescription = "Messages taken over" }, look.ionDeep, look.level4)
        when (home) {
            null -> Hint("They are not in TwoDB yet. Allow “SMS in Engage” above.")
            c.w.home.id -> {
                Text("They go into this workspace.")
                if (known.spaces.size > 1) ChooseRow("Space", known.spaces, choices.smsSpace ?: known.spaces[0].first, { choices.smsSpace = it; turn++ }, hint = "For phone lines that are new. The others stay where they are.")
            }
            else -> { Text("They go into “${names[home] ?: "another workspace"}”."); TextButton("Use this workspace instead", { app.useSms(c, c.store.usualSpace()); turn++ }, kind = Kind.Secondary) }
        }
        Hint("JPEG, PNG and GIF pictures can be sent from this phone with its SIM, up to 1 MiB in one message. Mobile data and carrier support are required.")
    }
    Section("Contacts") {
        var on by remember { mutableStateOf(app.phonebook.wanted(c.w.home.id)) }
        val allowed = asks.first { it.id == "contacts" }.given
        val go = rememberDo()
        SwitchRow("Contacts of TwoDB in this phone", on && allowed, { want ->
            go { if (want) { app.phonebook.switchOn(c.w.home.id, names[c.w.home.id] ?: "TwoDB"); on = true; app.phonebook.sync(c.w.home.id) } else { app.phonebook.switchOff(c.w.home.id); on = false } }
        }, enabled = allowed, hint = if (!allowed) "Allow the contacts of this phone first." else "As the account “TwoDB”, so the phone app and others show the names. What you change there comes back here. Switching it off deletes them only from this phone.")
    }
    Section("Space") {
        var space by remember { mutableIntStateOf(choices.megabytes) }
        ChooseRow("Space for files", (SPACE + (space to "$space MB")).distinctBy { it.first }, space, { space = it; choices.megabytes = it }, hint = "What was not opened for the longest time goes first, and is loaded again when it is opened. This counts from the next start of the app.")
    }
}

//== Notifications
private val NOTIFY = listOf("all" to "All mail", "important" to "People you wrote to", "none" to "None")
@Composable
private fun NotificationsPage() {
    val c = engage
    val start = known().start
    val ask = rememberAsks().first { it.id == "notifications" }
    val choices = remember { Choices(c.app) }
    var often by remember { mutableStateOf(choices.often) }
    val push by (c.app.applicationContext as EngageApp).push.state.collectAsState()
    val go = rememberDo()
    Section("On this phone") {
        SwitchRow("Notifications on this phone", ask.given, { ask.run() }, hint = if (ask.given) "Sounds and more are in the settings of the phone." else "Without them, you see what is new when you open Engage.")
        if (push != Push.State.On) SwitchRow(
            "Look for new mail while Engage is closed", often, { on -> often = on; choices.often = on; Background.often(c.app, on) },
            hint = "Every 15 minutes at most, as Android allows. This server cannot wake the phone yet. SMS written on the web are sent then too. It costs some battery.",
        )
    }
    Section("New mail", text = "Which mail your phone and your Mac tell you about.") {
        if (start.accounts.isEmpty()) Text("No accounts yet.", color = look.muted)
        for (a in start.accounts) ChooseRow(a.address, NOTIFY, a.notify, { v -> go { save(a.id, "notify" to js(v)) } })
    }
    Section("Events", text = "When you are reminded is said in the settings of a calendar, or in the event. The phone does it by itself, also without a network.") {}
}
private suspend fun Store.save(account: String, vararg what: Pair<String, kotlinx.serialization.json.JsonElement>) =
    tell("engage.account.save", *(listOf("id" to js(account)) + listOf("name", "color", "signature", "calendars", "contacts", "notify").map { it to js(null as String?) } + what).toMap().toList().toTypedArray())

//== Accounts
private val STATES = mapOf("connecting" to "Connecting", "importing" to "Reading old mail", "needs_sign_in" to "Not connected", "failed" to "Problem", "removing" to "Being removed")
@Composable
private fun AccountsPage() {
    val c = engage
    val start = known().start
    val google = rememberGoogle()
    val go = rememberDo()
    var edit by rememberKept<Account?> { null }
    var remove by rememberKept<Account?> { null }
    var identity by rememberKept<Identity?> { null }
    AccountWarnings(start.accounts)
    PartWarnings(start.accounts, "calendars")
    PartWarnings(start.accounts, "contacts")
    if (start.accounts.isEmpty()) Text("No accounts yet.", color = look.muted)
    for (a in start.accounts) key(a.id) {
        Column(Modifier.fillMaxWidth().background(look.level3, MaterialTheme.shapes.medium).padding(12.dp)) {
            Rowed {
                ColorDot(a.color)
                Column(Modifier.weight(1f)) { Text(a.name, style = MaterialTheme.typography.titleSmall); Hint(a.address) }
                STATES[a.state]?.let { Tag(it, strong = a.state == "failed" || a.state == "needs_sign_in") }
                IconButton("Edit ${a.address}", Icons.Pencil, { edit = a })
                IconButton("Remove ${a.address}", Icons.Trash2, { remove = a }, tint = look.danger)
            }
            if (a.state == "importing") {
                if (a.to_import > 0) LinearProgressIndicator({ (a.imported.toFloat() / a.to_import).coerceIn(0f, 1f) }, Modifier.fillMaxWidth().semantics { contentDescription = "Old mail" }, look.ionDeep, look.level5)
                Hint((if (a.to_import > 0) "%,d of %,d".format(a.imported, a.to_import) else "%,d".format(a.imported)) + ". The newest comes first, so you can start already.")
            }
            for (i in start.identities.filter { it.account_id == a.id }) Rowed {
                Column(Modifier.weight(1f)) { Text(i.name); Hint("${i.address} · also sends as this") }
                IconButton("Edit ${i.address}", Icons.Pencil, { identity = i })
                IconButton("Remove ${i.address}", Icons.Trash2, { go { tell("engage.account.delete_identity", "account" to js(a.id), "id" to js(i.id)); c.say("The address was removed.") } }, tint = look.danger)
            }
            TextButton("Another address to send as", { identity = Identity(a.id, "", "", a.name) }, kind = Kind.Ghost, icon = Icons.Plus)
            if (a.provider == "gmail" && a.state != "removing" && !(a.calendars && a.contacts)) {
                TextButton("Also use its ${if (a.calendars) "contacts" else if (a.contacts) "calendars" else "calendars and contacts"}", { google(a, null, true, true) }, kind = Kind.Ghost, icon = Icons.Plus)
                Hint("Google asks you to allow it. They are then kept the same here and there.")
            }
        }
    }
    edit?.let { EditAccount(it) { edit = null } }
    identity?.let { EditIdentity(it) { identity = null } }
    remove?.let { a -> AskDialog("Remove ${a.address}?", "Its mail, calendars and contacts are deleted here. Nothing changes at the provider.", "Remove", { remove = null }) { c.store.tell("engage.account.remove", "id" to js(a.id)); c.say("The account is being removed.") } }
}
/** Formatted text in a box. One with more than the editor knows is shown, and can only be begun anew. */
@Composable
private fun SignatureField(label: String, value: String, onChange: (String) -> Unit) {
    var fixed by remember { mutableStateOf(Rich.read(value) == null) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium)
        val box = Modifier.fillMaxWidth().background(look.level3, MaterialTheme.shapes.small).border(1.dp, look.outline, MaterialTheme.shapes.small).padding(12.dp)
        if (fixed) { Box(box) { MailFrame(value, label) }; TextButton("Write a new one", { onChange(""); fixed = false }, kind = Kind.Ghost); Hint("This one has parts that can only be changed on the web.") }
        else RichField(value, label, onChange, {}, box)
    }
}
@Composable
private fun EditAccount(a: Account, onClose: () -> Unit) {
    val c = engage
    val google = rememberGoogle()
    var name by rememberSaveable { mutableStateOf(a.name) }
    var color by rememberSaveable { mutableStateOf(a.color) }
    var signature by rememberSaveable { mutableStateOf(a.signature) }
    var calendars by rememberSaveable { mutableStateOf(a.calendars) }
    var contacts by rememberSaveable { mutableStateOf(a.contacts) }
    var permit by rememberSaveable { mutableStateOf(false) }
    FormDialog(a.address, "Save", onClose, name.isNotBlank(), run = {
        permit = false
        try {
            c.store.save(a.id, "name" to js(name.trim()), "color" to js(color), "signature" to js(signature), "calendars" to js(calendars.takeIf { it != a.calendars }), "contacts" to js(contacts.takeIf { it != a.contacts }))
        } catch (e: BridgeException) {
            if (e.code != "engage.needs_permission") throw e
            permit = true
            throw BridgeException(e.code, "You have not allowed this at Google yet. Nothing of this account was changed.")
        }
    }) {
        if (permit) TextButton("Allow at Google", { google(a, null, calendars, contacts) }, kind = Kind.Secondary)
        Field(name, { name = it.take(100) }, "Name", showLabel = true)
        Hint("People you write to see it.")
        ColorPicker(color) { color = it }
        SignatureField("Signature", signature) { signature = it }
        if (a.provider == "gmail") {
            SwitchRow("Calendars", calendars, { calendars = it }, hint = "Kept the same here and at Google.")
            SwitchRow("Contacts", contacts, { contacts = it }, hint = "Kept the same here and at Google.")
        }
    }
}
@Composable
private fun EditIdentity(i: Identity, onClose: () -> Unit) {
    val c = engage
    val account = known().start.accounts.firstOrNull { it.id == i.account_id }
    val id = rememberSaveable { i.id.ifEmpty { Ids.new() } }
    var address by rememberSaveable { mutableStateOf(i.address) }
    var name by rememberSaveable { mutableStateOf(i.name) }
    var own by rememberSaveable { mutableStateOf(!i.signature.isNullOrEmpty()) }
    var signature by rememberSaveable { mutableStateOf(i.signature.orEmpty()) }
    FormDialog(i.address.ifEmpty { "Another address" }, "Save", onClose, isAddress(address.trim()) && name.isNotBlank(), run = { c.store.tell("engage.account.save_identity", "identity" to row(Identity(i.account_id, id, address.trim(), name.trim(), if (own) signature else null))) }) {
        Field(address, { address = it }, "Address", showLabel = true, keyboard = KeyboardType.Email)
        Hint("The provider of ${account?.address ?: "the account"} has to allow it.")
        Field(name, { name = it }, "Name", showLabel = true)
        Text("Signature", style = MaterialTheme.typography.bodyMedium)
        Chips("Signature", listOf(false to "That of the account", true to "Its own"), own, { own = it })
        if (own) SignatureField("Text of the signature", signature) { signature = it }
    }
}

//== Labels
@Composable
private fun LabelsPage() {
    val c = engage
    val start = known().start
    val all = remember(start.labels) { tree(start.labels) }
    val go = rememberDo()
    var edit by rememberKept<Label?> { null }
    var remove by rememberKept<Label?> { null }
    Hint("They sort your conversations, like folders. They exist only here.")
    if (all.isEmpty()) Empty("No labels yet", icon = Icons.Tag)
    for ((l, depth) in all) key(l.id) {
        val same = all.map { it.first }.filter { it.inside == l.inside }
        val i = same.indexOf(l)
        Rowed {
            Spacer(Modifier.width((16 * minOf(depth, 5)).dp))
            ColorDot(l.color)
            Text(l.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            IconButton("Move ${l.name} up", Icons.ArrowUp, { go { tell("engage.label.save", "label" to row(l.copy(position = if (i >= 2) (same[i - 2].position + same[i - 1].position) / 2 else same[i - 1].position - 1))) } }, enabled = i > 0)
            IconButton("Edit ${l.name}", Icons.Pencil, { edit = l })
            IconButton("Delete ${l.name}", Icons.Trash2, { remove = l }, tint = look.danger)
        }
    }
    edit?.let { EditLabel(it) { edit = null } }
    remove?.let { l -> AskDialog("Delete “${l.name}”?", "The conversations stay, without this label.", "Delete", { remove = null }) { c.store.tell("engage.label.delete", "id" to js(l.id)); c.say("The label was deleted.") } }
}
/** Not inside itself, nor inside one that is in it. */
fun placesFor(l: Label?, all: List<Label>): List<Pair<Label, Int>> {
    fun within(id: String?, seen: Set<String> = emptySet()): Boolean = l != null && id != null && id !in seen && (id == l.id || within(all.firstOrNull { it.id == id }?.inside, seen + id))
    return tree(all).filter { !within(it.first.id) }
}
@Composable
fun EditLabel(l: Label?, onClose: () -> Unit) {
    val c = engage
    val start = known().start
    val id = rememberSaveable { l?.id ?: Ids.new() }
    var name by rememberSaveable { mutableStateOf(l?.name.orEmpty()) }
    var color by rememberSaveable { mutableStateOf(l?.color ?: "#4f63ad") }
    var inside by rememberSaveable { mutableStateOf(l?.inside) }
    FormDialog(if (l != null) "Edit label" else "New label", if (l != null) "Save" else "Create", onClose, name.isNotBlank(), run = {
        c.store.tell("engage.label.save", "label" to row(Label(id, c.store.me, name.trim(), color, inside, l?.position ?: ((start.labels.maxOfOrNull { it.position } ?: 0.0).coerceAtLeast(0.0) + 1))))
    }) {
        Field(name, { name = it.take(60) }, "Name", showLabel = true)
        ColorPicker(color) { color = it }
        ChooseRow("Inside", listOf<Pair<String?, String>>(null to "Nothing") + placesFor(l, start.labels).map { (x, depth) -> x.id to "\u2003".repeat(depth) + x.name }, inside, { inside = it })
    }
}

//== Rules
private val WHERE = linkedMapOf("From" to "Sender", "To" to "Recipient", "Subject" to "Subject", "Text" to "Text", "HasFile" to "Has a file")
private val DO = linkedMapOf("Archive" to "Archive", "Trash" to "Trash", "Spam" to "Spam", "Star" to "Star", "MarkRead" to "Mark as read", "Mute" to "Mute")
fun describe(r: Rule, labels: List<Label>): String {
    val at = r.conditions.joinToString(" and ") { if (it.field == "HasFile") "it has a file" else "${(WHERE[it.field] ?: it.field).lowercase()} has “${it.has}”" }
    val what = r.actions.map(::wordOf).joinToString(", ") { a -> if (a.startsWith("label ")) "label “${labels.firstOrNull { it.id == a.removePrefix("label ") }?.name ?: "deleted"}”" else (DO[a] ?: a).lowercase() }
    return "If $at: $what"
}
@Composable
private fun RulesPage(new: Boolean, onNewDone: () -> Unit) {
    val c = engage
    val start = known().start
    val go = rememberDo()
    val rules = rememberLive(listOf(Area.Settings)) { ask<List<Rule>>("engage.rule.list").sortedBy { it.position } }
    var edit by rememberKept<Rule?> { null }
    var remove by rememberKept<Rule?> { null }
    var run by rememberKept<Rule?> { null }
    Hint("What happens with new mail by itself.")
    Loaded(rules) { all ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (all.isEmpty()) Empty("No rules yet", icon = Icons.Filter)
            for (r in all) key(r.id) {
                Column(Modifier.fillMaxWidth().background(look.level3, MaterialTheme.shapes.medium).padding(12.dp, 6.dp)) {
                    SwitchRow(r.name, r.active, { on -> go { tell("engage.rule.save", "rule" to row(r.copy(active = on))) } }, hint = describe(r, start.labels) + if (r.account_id == null) "" else " · only ${start.accounts.firstOrNull { it.id == r.account_id }?.address ?: "a removed account"}")
                    Row { IconButton("Run ${r.name} for old mail", Icons.Play, { run = r }); IconButton("Edit ${r.name}", Icons.Pencil, { edit = r }); IconButton("Delete ${r.name}", Icons.Trash2, { remove = r }, tint = look.danger) }
                }
            }
        }
    }
    if (new) EditRule(null, (rules.data.orEmpty().maxOfOrNull { it.position } ?: 0.0).coerceAtLeast(0.0) + 1, onNewDone)
    edit?.let { EditRule(it, it.position) { edit = null } }
    run?.let { r -> AskDialog("Run “${r.name}” for old mail?", "${describe(r, start.labels)}. This changes all mail that fits, and cannot be undone at once.", "Run", { run = null }, danger = false) { c.store.tell("engage.rule.run", "id" to js(r.id)); c.say("It is running in the background.") } }
    remove?.let { r -> AskDialog("Delete “${r.name}”?", "What it did stays as it is.", "Delete", { remove = null }) { c.store.tell("engage.rule.delete", "id" to js(r.id)); c.say("The rule was deleted.") } }
}
@Composable
private fun EditRule(r: Rule?, position: Double, onClose: () -> Unit) {
    val c = engage
    val start = known().start
    val id = rememberSaveable { r?.id ?: Ids.new() }
    var name by rememberSaveable { mutableStateOf(r?.name.orEmpty()) }
    var account by rememberSaveable { mutableStateOf(r?.account_id) }
    var conditions by rememberKept { r?.conditions ?: listOf(Condition("From")) }
    var actions by rememberKept { r?.actions?.map(::wordOf) ?: listOf("Archive") }
    val choices = DO.toList() + tree(start.labels).map { (l, _) -> "label ${l.id}" to "Label “${l.name}”" }
    FormDialog(if (r != null) "Edit rule" else "New rule", if (r != null) "Save" else "Create", onClose, name.isNotBlank() && conditions.all { it.field == "HasFile" || it.has.isNotBlank() }, run = {
        val clean = conditions.map { Condition(it.field, if (it.field == "HasFile") "" else it.has.trim()) }
        c.store.tell("engage.rule.save", "rule" to row(Rule(id, c.store.me, account, name.trim(), clean, actions.distinct().map(::actionOf), r?.active ?: true, position)))
    }) {
        Field(name, { name = it.take(60) }, "Name", showLabel = true)
        if (start.accounts.size > 1) ChooseRow("Account", listOf<Pair<String?, String>>(null to "All accounts") + start.accounts.map { it.id to it.address }, account, { account = it })
        Text("If all of this is true", style = MaterialTheme.typography.titleSmall)
        conditions.forEachIndexed { i, x ->
            fun put(n: Condition) { conditions = conditions.toMutableList().also { it[i] = n } }
            Column(Modifier.background(look.level3, MaterialTheme.shapes.small).padding(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) { ChooseRow("Condition ${i + 1}", WHERE.toList(), x.field, { put(x.copy(field = it)) }, Modifier.weight(1f)); IconButton("Remove condition ${i + 1}", Icons.X, { conditions = conditions.filterIndexed { n, _ -> n != i } }, enabled = conditions.size > 1) }
                if (x.field != "HasFile") Field(x.has, { put(x.copy(has = it)) }, "Text ${i + 1}", placeholder = "has this text")
            }
        }
        TextButton("Condition", { conditions = conditions + Condition("Subject") }, kind = Kind.Ghost, icon = Icons.Plus)
        Text("Then do this", style = MaterialTheme.typography.titleSmall)
        actions.forEachIndexed { i, a ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                ChooseRow("Action ${i + 1}", choices, a, { v -> actions = actions.toMutableList().also { it[i] = v } }, Modifier.weight(1f), shown = choices.firstOrNull { it.first == a }?.second ?: "A deleted label")
                IconButton("Remove action ${i + 1}", Icons.X, { actions = actions.filterIndexed { n, _ -> n != i } }, enabled = actions.size > 1)
            }
        }
        TextButton("Action", { actions = actions + (choices.firstOrNull { it.first !in actions }?.first ?: "Star") }, kind = Kind.Ghost, icon = Icons.Plus)
    }
}

//== Senders
@Composable
private fun SendersPage() {
    val go = rememberDo()
    val senders = rememberLive(listOf(Area.Settings)) { ask<List<Sender>>("engage.sender.list") }
    Hint("Those you have blocked, and those whose pictures are always shown. You decide that in a mail.")
    Loaded(senders) { all ->
        Column {
            if (all.isEmpty()) Empty("Nothing decided yet", icon = Icons.UserRoundX)
            for (s in all) Rowed {
                Column(Modifier.weight(1f)) { Text(if (s.name.isBlank()) s.address else "${s.name} (${s.address})"); Hint(listOfNotNull("Blocked".takeIf { s.blocked }, "Pictures are always shown".takeIf { s.show_images }).joinToString(" · ")) }
                TextButton(if (s.blocked) "Unblock" else "Ask again", { go { tell("engage.sender.save", "address" to js(s.address), "blocked" to js(false.takeIf { s.blocked }), "show_images" to js(false.takeIf { s.show_images })) } }, Modifier.semantics { contentDescription = "${if (s.blocked) "Unblock" else "Ask again for"} ${s.address}" }, Kind.Secondary)
            }
        }
    }
}

//== General
@Composable
private fun GeneralPage() {
    val c = engage
    val start = known().start
    val p = start.preference ?: Preference(rememberSaveable { Ids.new() }, c.store.me, time_zone = ZoneId.systemDefault().id)
    val go = rememberDo()
    fun save(n: Preference) = go { tell("engage.preference.save", "preference" to row(n)) }
    var line by rememberKept<SmsLine?> { null }
    Section("Mail") {
        if (start.accounts.isNotEmpty()) ChooseRow("Write with", start.accounts.map { it.id to it.address }, p.default_account, { save(p.copy(default_account = it)) }, shown = start.accounts.firstOrNull { it.id == p.default_account }?.address ?: "The first account")
        ChooseRow("Undo sending", (listOf(0L, 5, 10, 20, 30, 60) + p.undo_seconds).distinct().sorted().map { it to if (it == 0L) "Not possible" else "$it seconds" }, p.undo_seconds, { save(p.copy(undo_seconds = it)) }, hint = "So long a mail waits before it is really sent.")
        ChooseRow("Swipe to the left", SWIPES.toList(), p.swipe_left, { save(p.copy(swipe_left = it)) })
        ChooseRow("Swipe to the right", SWIPES.toList(), p.swipe_right, { save(p.copy(swipe_right = it)) })
    }
    Section("Calendar") {
        val mine = start.calendars.filter { !it.read_only }
        if (mine.isNotEmpty()) ChooseRow("New events go into", mine.map { it.id to it.name }, p.default_calendar, { save(p.copy(default_calendar = it)) }, shown = mine.firstOrNull { it.id == p.default_calendar }?.name ?: "The first calendar")
        ChooseRow("Time zone", remember(p.time_zone) { zoneList(p.time_zone) }, p.time_zone, { save(p.copy(time_zone = it)) })
        ChooseRow("The week starts on", listOf("monday" to "Monday", "sunday" to "Sunday", "saturday" to "Saturday"), p.week_starts, { save(p.copy(week_starts = it)) })
    }
    if (start.lines.isNotEmpty()) Section("Phone lines", text = "The SIMs of phones with Engage.") {
        for (l in start.lines) Rowed { ColorDot(l.color); Column(Modifier.weight(1f)) { Text(nameOfLine(l)); Hint("${l.sim} in ${l.phone}") }; IconButton("Edit ${l.sim}", Icons.Pencil, { line = l }) }
    }
    line?.let { l ->
        var number by rememberSaveable { mutableStateOf(l.number) }
        var color by rememberSaveable { mutableStateOf(l.color) }
        FormDialog("${l.sim} in ${l.phone}", "Save", { line = null }, run = { c.store.tell("engage.sms.save_line", "line" to row(l.copy(number = number.trim(), color = color))) }) {
            Field(number, { number = it.take(30) }, "Number", showLabel = true, keyboard = KeyboardType.Phone)
            Hint("Some SIM cards do not know it.")
            ColorPicker(color) { color = it }
        }
    }
}
