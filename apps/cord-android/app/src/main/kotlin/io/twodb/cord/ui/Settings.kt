package io.twodb.cord.ui

import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import io.twodb.cord.*
import io.twodb.kit.*
import java.time.ZoneId

/** What only this phone knows. */
class Choices(context: Context) {
    private val kept = context.getSharedPreferences("cord", Context.MODE_PRIVATE)
    var often: Boolean get() = kept.getBoolean("often", false); set(v) = kept.edit { putBoolean("often", v) }
    /** For files that were opened or loaded. The app reads it when it starts. */
    var megabytes: Int get() = kept.getInt("megabytes", 1024); set(v) = kept.edit { putInt("megabytes", v) }
    /** Whether the user was asked for notifications. Only once by itself. */
    var asked: Boolean get() = kept.getBoolean("asked", false); set(v) = kept.edit { putBoolean("asked", v) }
}
private val SPACE = listOf(256 to "256 MB", 1024 to "1 GB", 4096 to "4 GB", 16384 to "16 GB")
private val TIMES = (0 until 48).map { "%02d:%02d".format(it / 2, it % 2 * 30) }

/** `/settings` */
@Composable
fun SettingsScreen() {
    val c = cord
    val store = c.store
    val known by store.known.collectAsState()
    val doing = rememberDoing()
    val me = known.people[store.me]
    val p = known.preference
    val zone = p?.time_zone ?: ZoneId.systemDefault().id
    val pick = rememberFacePicker { f -> savePerson(this.known.value.people[this.me]?.about.orEmpty(), null, f) }
    fun save(change: (Preference) -> Preference) = doing.run { savePreference(change) }
    val zones = remember(zone) { (ZoneId.getAvailableZoneIds().filter { '/' in it && !it.startsWith("Etc/") && !it.startsWith("SystemV/") } + "UTC" + zone).distinct().sorted().map { it to it } }
    Column(Modifier.fillMaxSize()) {
        Head("Settings")
        Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
            Section("Workspace") { Workspaces(c.kit, { c.nav.go(Route.AddServer) }) }
            Section("You", text = "Your name is changed in TwoDB.") {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Face(store.me, 72.dp)
                    Column {
                        Text(me?.name.orEmpty(), style = MaterialTheme.typography.titleMedium)
                        FaceButtons(me?.picture != null, pick) { doing.run { savePerson(me?.about.orEmpty(), null) } }
                    }
                }
                EditLine("About you", me?.about.orEmpty(), { t -> doing.run { savePerson(t, this.known.value.people[this.me]?.picture) } }, 200, placeholder = "Such as: on holiday until Monday")
                Text("One line that everybody in the workspace sees.", color = look.muted, style = MaterialTheme.typography.bodySmall)
            }
            Section("Privacy") {
                SwitchRow("Others see what I have read", p?.receipts ?: true, { on -> save { it.copy(receipts = on) } }, hint = "If this is off, you do not see it of others either.")
                SwitchRow("Others see when I am online and typing", p?.presence ?: true, { on -> save { it.copy(presence = on) } }, hint = "If this is off, you do not see it of others either.")
            }
            Section("Notifications") {
                OnThisPhone()
                ChooseRow("What a notification shows", listOf("all" to "Who wrote, and the message", "name" to "Only who wrote", "nothing" to "Only that there is something new"), p?.preview ?: "all", { v -> save { it.copy(preview = v) } })
                val quiet = p?.quiet_from != null
                SwitchRow("Quiet hours", quiet, { on -> save { if (on) it.copy(quiet_from = "22:00", quiet_to = "07:00", time_zone = zone) else it.copy(quiet_from = null, quiet_to = null) } }, hint = "Messages come without a sound then.")
                if (quiet) {
                    val (from, to) = p.quiet_from!! to p.quiet_to.orEmpty()
                    ChooseRow("From", (TIMES + from).distinct().sorted().map { it to it }, from, { v -> save { it.copy(quiet_from = v) } })
                    ChooseRow("To", (TIMES + to).filter { it.isNotEmpty() }.distinct().sorted().map { it to it }, to, { v -> save { it.copy(quiet_to = v) } })
                }
                ChooseRow("Time zone", zones, zone, { v -> save { it.copy(time_zone = v) } }, hint = "For quiet hours, and for the times in this app.")
            }
            Section("This phone") {
                val choices = remember { Choices(c.app) }
                var space by remember { mutableIntStateOf(choices.megabytes) }
                ChooseRow("Space for files", (SPACE + (space to "$space MB")).distinctBy { it.first }, space, { space = it; choices.megabytes = it }, hint = "What was not opened for the longest time goes first, and is loaded again when it is opened. This counts from the next start of the app.")
            }
            Text("Cord ${BuildConfig.VERSION_NAME}", Modifier.padding(vertical = 12.dp), look.muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** Whether this phone shows notifications, and how it learns of new messages while the app is closed. */
@Composable
private fun OnThisPhone() {
    val context = LocalContext.current
    val c = cord
    val seen by c.kit.onScreen.collectAsState()
    var turn by remember { mutableIntStateOf(0) }
    // It can be changed in the settings of the phone meanwhile.
    val allowed = remember(seen, turn) { Notices.allowed(context) }
    val toAsk = remember(seen, turn) { Notices.toAsk(context) }
    val settings = { context.startActivity(Notices.settings(context)) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> turn++; if (!ok) settings() }
    val choices = remember { Choices(c.app) }
    var often by remember { mutableStateOf(choices.often) }
    SwitchRow("Notifications on this phone", allowed, { on -> if (on && toAsk != null) ask.launch(toAsk) else settings() }, hint = if (allowed) null else "Without them, you see what is new when you open Cord.")
    val push by (context.applicationContext as CordApp).push.state.collectAsState()
    if (push != Push.State.On) SwitchRow(
        "Look for new messages while Cord is closed", often, { on -> often = on; choices.often = on; Background.often(context, on) }, enabled = allowed,
        hint = "Every 15 minutes at most, as Android allows. This server cannot wake the phone yet. It costs some battery.",
    )
}
