package io.twodb.engage.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import io.twodb.engage.*
import io.twodb.engage.contacts.Phonebook
import io.twodb.engage.sms.SmsWork
import io.twodb.kit.*

/** Something that Android only gives if the user agrees. Engage works without each of them. */
class Ask(val id: String, val title: String, val why: String, val button: String, val icon: ImageVector, val given: Boolean, val run: () -> Unit)

fun Context.settingsOf(what: String): Intent = Intent(what, "package:$packageName".toUri())
/** Opens a page of the phone's settings. Some makers have left some of them out. */
fun Context.openSettings(vararg all: Intent) { for (i in all) try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return } catch (_: ActivityNotFoundException) {} catch (_: SecurityException) {} }
fun savesBattery(context: Context) = !context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)

/** All of them, in the order in which they are asked for. */
// The page for the battery is only the list of apps; it asks for nothing.
@SuppressLint("BatteryLife", "InlinedApi")
@Composable
fun rememberAsks(): List<Ask> {
    val c = engage
    val context = LocalContext.current
    val app = c.app.applicationContext as EngageApp
    // It can be changed in the settings of the phone meanwhile.
    val seen by c.kit.onScreen.collectAsState()
    val sms by app.sms.state.collectAsState()
    var turn by remember { mutableIntStateOf(0) }
    val notify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> turn++; if (!ok) context.openSettings(Notices.settings(context)) }
    val role = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        turn++
        if (SmsWork.hasRole(context)) app.useSms(c, c.store.usualSpace()) else { app.sms.look(); c.say("Android did not make Engage the SMS app. It can be chosen in the settings of the phone too, under “Default apps”.") }
    }
    val contacts = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { all ->
        turn++
        c.names.forget()
        if (!all.values.all { it }) context.openSettings(context.settingsOf(Settings.ACTION_APPLICATION_DETAILS_SETTINGS))
    }
    return remember(c, seen, sms.role, turn) {
        listOfNotNull(
            Ask("notifications", "Notifications", "Engage tells you of new mail and messages, and reminds you of events.", "Allow", Icons.Bell, Notices.allowed(context)) { Notices.toAsk(context)?.let(notify::launch) ?: context.openSettings(Notices.settings(context)) },
            if (!SmsWork.canHave(context)) null else Ask("sms", "SMS in Engage", "Engage becomes the SMS app of this phone. All messages are then in TwoDB too, and you can write them on every device.", "Choose Engage", Icons.MessageSquare, SmsWork.hasRole(context) && Choices(context).smsHome != null) {
                if (SmsWork.hasRole(context)) app.useSms(c, c.store.usualSpace()) else try { role.launch(context.getSystemService(RoleManager::class.java).createRequestRoleIntent(RoleManager.ROLE_SMS)) } catch (_: ActivityNotFoundException) { context.openSettings(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)) }
            },
            Ask("contacts", "Contacts of this phone", "Engage shows the names of your phone contacts at calls and messages, and can put the contacts of TwoDB into the phone. Your other phone contacts are only read here, and never uploaded.", "Allow", Icons.Contact, Phonebook.allowed(context)) { contacts.launch(arrayOf(Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS)) },
            if (Reminders.exact(context)) null else Ask("alarms", "Reminders on time", "Android only lets Engage remind you to the minute if you allow it. Otherwise reminders can come some minutes late.", "Allow", Icons.Clock, false) { context.openSettings(context.settingsOf(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM), context.settingsOf(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)) },
            Ask("battery", "Without battery saving", "Android stops apps that are not used for a while, some makers sooner than others. Choose “Not optimised” or “No restrictions” for Engage, so that messages and reminders come in time.", "Open the settings", Icons.BatteryCharging, !savesBattery(context)) { context.openSettings(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), context.settingsOf(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)) },
        )
    }
}
/** The first one that is missing and was not put away, one at a time. The settings have all of them. */
@Composable
fun AskBanner() {
    val context = LocalContext.current
    val choices = remember { Choices(context) }
    var turn by remember { mutableIntStateOf(0) }
    val all = rememberAsks()
    val now = remember(all, turn) { all.firstOrNull { !it.given && !choices.asked(it.id) } } ?: return
    fun away() { choices.askedNow(now.id); turn++ }
    Row(Modifier.fillMaxWidth().background(look.level3).padding(14.dp), Arrangement.spacedBy(12.dp)) {
        Icon(now.icon, null, Modifier.padding(top = 2.dp).size(20.dp), tint = look.ionDeep)
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            Text(now.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
            Text(now.why, color = look.muted, style = MaterialTheme.typography.bodyMedium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                TextButton(now.button, { away(); now.run() })
                TextButton("Not now", ::away, kind = Kind.Ghost)
            }
        }
    }
}
