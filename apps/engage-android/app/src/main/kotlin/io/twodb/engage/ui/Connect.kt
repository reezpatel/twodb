package io.twodb.engage.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.kit.*

/** Goes to Google to sign in, for a new account or an old one. `calendars` and `contacts` ask to allow these too. */
@Composable
fun rememberGoogle(): (Account?, String?, Boolean?, Boolean?) -> Unit {
    val c = engage
    val context = LocalContext.current
    var busy by remember { mutableStateOf(false) }
    return { account, space, calendars, contacts ->
        if (!busy) {
            busy = true
            c.act {
                try {
                    val begun = askIn<Begun>(space ?: usualSpace(), "engage.account.begin", "provider" to js("gmail"), "account" to js(account?.id), "from_app" to js(true), "calendars" to js(calendars), "contacts" to js(contacts))
                    c.say(if (openBrowser(context, begun.app_url ?: begun.url)) "Go on in your browser, where you have to be signed in to TwoDB as well. The account then comes here by itself." else "This phone has no browser.")
                } finally { busy = false }
            }
        }
    }
}

@Composable
fun NoAccounts() {
    var add by rememberSaveable { mutableStateOf(false) }
    Empty("No mail account yet", icon = Icons.Mail, text = "Add one, and its mail comes here. Calendar and contacts work without.") { TextButton("Add an account", { add = true }, icon = Icons.Plus) }
    if (add) AddAccount { add = false }
}

@Composable
fun AddAccount(onClose: () -> Unit) {
    val c = engage
    val start = known().start
    val google = rememberGoogle()
    var space by rememberSaveable { mutableStateOf(c.store.usualSpace()) }
    var imap by rememberKept<Preset?> { null }
    var own by rememberSaveable { mutableStateOf(false) }
    if (imap != null || own) { ImapForm(imap, null, space, onClose); return }
    val gmail = start.providers.any { it.id == "gmail" && it.ready }
    FormDialog("Add an account", "", onClose, run = null) {
        SpaceField(space) { space = it }
        val wide = Modifier.fillMaxWidth()
        if (gmail) TextButton("Gmail", { google(null, space, null, null); onClose() }, wide, Kind.Secondary)
        for (p in start.providers.flatMap { it.presets }) TextButton(p.label, { imap = p }, wide, Kind.Secondary)
        TextButton("Another mail server", { own = true }, wide, Kind.Secondary)
        if (!gmail) Hint("Gmail is missing until a super admin has registered this server at Google, in the settings of Engage on the web.")
    }
}
/** Only to change the password, with the servers and the user name from last time. */
@Composable
fun ConnectAgain(a: Account, onClose: () -> Unit) {
    val presets = known().start.providers.flatMap { it.presets }
    val last = rememberLive(emptyList(), a.id) { ask<ImapServers>("engage.account.servers", "id" to js(a.id)) }
    val s = last.data
    if (s != null) ImapForm(Preset("", "", s.imap, s.smtp, presets.firstOrNull { it.imap.host == s.imap.host }?.hint.orEmpty()), a, null, onClose, s.user)
    else FormDialog("Connect ${a.address} again", "", onClose, run = null) { Loaded(last) {} }
}
@Composable
private fun ImapForm(preset: Preset?, account: Account?, space: String?, onClose: () -> Unit, before: String? = null) {
    val c = engage
    var address by rememberSaveable { mutableStateOf(account?.address.orEmpty()) }
    var name by rememberSaveable { mutableStateOf(account?.name.orEmpty()) }
    var user by rememberSaveable { mutableStateOf(before?.takeIf { it != account?.address }.orEmpty()) }
    // Never saved by Android.
    var password by remember { mutableStateOf("") }
    var imap by rememberKept { preset?.imap ?: MailServer("", 993) }
    var smtp by rememberKept { preset?.smtp ?: MailServer("", 465) }
    var more by rememberSaveable { mutableStateOf(preset == null) }
    val a = address.trim()
    val ready = a.isNotEmpty() && password.isNotEmpty() && imap.host.isNotBlank() && smtp.host.isNotBlank()
    FormDialog(if (account != null) "Connect ${account.address} again" else "Add ${preset?.label ?: "a mail account"}", if (account != null) "Connect" else "Add", onClose, ready, run = {
        c.store.askIn<Account>(space ?: c.store.usualSpace(), "engage.account.add_imap", "account" to js(account?.id), "address" to js(a), "name" to js(name.trim().ifEmpty { a }), "user" to js(user.trim().ifEmpty { a }), "password" to js(password), "imap" to row(imap), "smtp" to row(smtp))
        c.store.syncNow()
        c.say(if (account != null) "The account is connected again." else "The account was added. Its mail is being read.")
    }) {
        if (!preset?.hint.isNullOrEmpty()) Text(preset!!.hint, color = look.muted)
        Field(address, { address = it }, "Address", showLabel = true, keyboard = KeyboardType.Email, enabled = account == null)
        if (account == null) Field(name, { name = it.take(100) }, "Your name", placeholder = "People you write to see it.", showLabel = true)
        PasswordField(password) { password = it }
        if (!more) TextButton("Servers", { more = true }, kind = Kind.Ghost, icon = Icons.Server)
        else {
            Server("Incoming (IMAP)", imap) { imap = it }
            Server("Outgoing (SMTP)", smtp) { smtp = it }
            Field(user, { user = it }, "User name", placeholder = "Only if it is not the address.", showLabel = true)
        }
    }
}
@Composable
private fun PasswordField(value: String, onValue: (String) -> Unit) = androidx.compose.material3.OutlinedTextField(
    value, onValue, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Password), shape = androidx.compose.foundation.shape.RoundedCornerShape(10.dp),
)
@Composable
private fun Server(label: String, v: MailServer, onChange: (MailServer) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(label, style = MaterialTheme.typography.titleSmall)
    Field(v.host, { onChange(v.copy(host = it.trim())) }, "$label address", placeholder = "mail.example.com", showLabel = true, keyboard = KeyboardType.Uri)
    Field(if (v.port == 0) "" else "${v.port}", { t -> onChange(v.copy(port = (t.filter { it in '0'..'9' }.take(6).toIntOrNull() ?: 0).coerceAtMost(65535))) }, "$label port", showLabel = true, keyboard = KeyboardType.Number)
    Chips("$label security", listOf("Tls" to "TLS", "StartTls" to "StartTLS"), v.security, { onChange(v.copy(security = it)) })
}

/** What is wrong with an account, or will be soon. The first is true if it does not work now. */
fun problemOf(a: Account, full: (Long) -> String, now: Long = System.currentTimeMillis()): Pair<Boolean, String>? {
    val until = a.access_until
    return when {
        a.state == "needs_sign_in" -> true to (a.problem ?: "${a.address} has to be connected again. Until then no mail comes in or goes out.")
        a.state == "failed" -> true to (a.problem ?: "${a.address} does not work at the moment.")
        until == null || until >= now + DAY -> null
        until <= now -> true to "The access to ${a.address} has ended. Sign in again."
        else -> false to "The access to ${a.address} ends ${full(until)}. Sign in again before that."
    }
}
/** Warns about accounts that need the user, with a button that solves it. */
@Composable
fun AccountWarnings(accounts: List<Account>) {
    val show = rememberShows()
    val google = rememberGoogle()
    var again by rememberKept<Account?> { null }
    for (a in accounts) problemOf(a, show::full)?.let { (bad, text) -> Banner(text, icon = Icons.CircleAlert, danger = bad, action = "Sign in again" to { if (a.provider == "gmail") google(a, null, null, null) else again = a }) }
    again?.let { ConnectAgain(it) { again = null } }
}
/** Why the calendars or contacts of Google accounts are not kept the same, with the way to allow it. Mail does not need them. */
@Composable
fun PartWarnings(accounts: List<Account>, part: String) {
    val google = rememberGoogle()
    for (a in accounts) {
        val problem = (if (part == "calendars") a.calendars_problem else a.contacts_problem) ?: continue
        // Without a connection, that is said already.
        if (!(if (part == "calendars") a.calendars else a.contacts) || a.state == "needs_sign_in") continue
        if (problem == "needs_permission") Banner("Google does not let TwoDB use the $part of ${a.address}. What is here stays, but nothing new comes in or goes out.", icon = Icons.CircleAlert, action = "Allow at Google" to { google(a, null, true.takeIf { part == "calendars" }, true.takeIf { part == "contacts" }) })
        else Banner("The $part of ${a.address}: $problem", icon = Icons.CircleAlert)
    }
}
