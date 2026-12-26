package io.twodb.kit

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.text.selection.SelectionContainer
import kotlinx.coroutines.delay

/** All workspaces, to choose one, add one or sign out. For the settings. */
@Composable
fun Workspaces(kit: Kit, onAnother: () -> Unit, modifier: Modifier = Modifier) {
    val homes by kit.homes.collectAsState()
    val names by kit.names.collectAsState()
    val session by kit.session.collectAsState()
    val open = (session as? Session.In)?.workspace?.home?.id
    var leaving by remember { mutableStateOf<Home?>(null) }
    val scope = rememberCoroutineScope()
    Column(modifier) {
        for (h in homes) {
            var menu by remember { mutableStateOf(false) }
            OpenRow(
                names[h.id].orEmpty(), { if (h.id != open) scope.launchCatching({}) { kit.choose(h.id) } }, text = h.server.substringAfter("://"), media = { Avatar(names[h.id].orEmpty(), null, square = true) },
                actions = {
                    if (h.id == open) Tag("Open")
                    Box {
                        IconButton("Options for ${names[h.id]}", Icons.EllipsisVertical, { menu = true })
                        DropdownMenu(menu, { menu = false }, containerColor = look.level3) { MenuItem("Sign out", Icons.LogOut, danger = true) { menu = false; leaving = h } }
                    }
                },
            )
        }
        TextButton("Another server or account", onAnother, kind = Kind.Ghost, icon = Icons.Plus)
    }
    leaving?.let { SignOutDialog(kit, it, names[it.id].orEmpty()) { leaving = null } }
}
@Composable
private fun SignOutDialog(kit: Kit, h: Home, name: String, onClose: () -> Unit) {
    var unsent by remember { mutableStateOf(false) }
    // It belongs to the kit, as this dialog goes away together with the workspace.
    if (unsent) AskDialog("Something is not sent yet", "What you wrote without a network in “$name” is lost if you sign out now.", "Sign out and lose it", onClose) { kit.scope.finish { kit.signOut(h.id, true) } }
    else AskDialog("Sign out of “$name”?", "Everything of this workspace is deleted from this phone. It stays on the server.", "Sign out", { if (!unsent) onClose() }) {
        try { kit.scope.finish { kit.signOut(h.id, false) } } catch (e: BridgeException) { if (e.code == "workspace.unsent") unsent = true else throw e }
    }
}

/** Tells of workspaces that were deleted without the user asking for it. Around the whole app. */
@Composable
fun RemovedDialogs(kit: Kit) {
    val all by kit.removed.collectAsState()
    val (r, name) = all.firstOrNull() ?: return
    val why = if (r.why == "away_too_long") "The server was not reached for 30 days, so everything of this workspace was deleted from this phone." else "This phone has no access to it any more, so everything of this workspace was deleted from it."
    AlertDialog(
        {}, { TextButton("OK", { kit.removed.value = kit.removed.value.drop(1) }) }, containerColor = look.level3, title = { Text("“$name” is gone from this phone") },
        text = { Text(why + if (r.lost) " What was not sent before is lost." else "") },
    )
}

/** Something about the sync that the user has to know, or nothing. */
data class SyncNote(val text: String, val danger: Boolean = false, val again: Boolean = false, val signIn: Boolean = false)
fun noteOf(s: SyncState): SyncNote? = when {
    s.problem?.code == "key.missing" -> SyncNote("Sign in again to go on. What you wrote is kept.", danger = true, signIn = true)
    s.download?.first == true -> SyncNote("Loading the workspace: ${count(s.download.rows)} entries…")
    s.days_left != null -> SyncNote("The server was not reached for a long time. In ${s.days_left} ${if (s.days_left == 1) "day" else "days"}, this copy is deleted.", danger = true, again = true)
    s.problem?.code == "server.unreachable" -> SyncNote("No connection. " + (if (s.unsent || s.files_waiting > 0) "What you wrote is sent as soon as there is one." else "You see what is on this phone."), again = true)
    s.problem != null -> SyncNote(s.problem.message, danger = true, again = true)
    s.files_no_space > 0 -> SyncNote("The workspace is full. ${count(s.files_no_space.toLong())} ${if (s.files_no_space == 1) "file waits" else "files wait"} until there is room.", danger = true)
    s.started_again -> SyncNote("The key of the copy on this phone was lost, so everything was loaded again.")
    else -> null
}
private fun count(n: Long) = "%,d".format(n)

/** Above the screens. A short gap in the network is not worth a word. */
@Composable
fun SyncBanner(state: SyncState, onAgain: () -> Unit, onSignIn: () -> Unit, modifier: Modifier = Modifier) {
    val note = noteOf(state)
    val quiet = state.problem?.code == "server.unreachable" && state.download == null
    var shown by remember { mutableStateOf(!quiet) }
    LaunchedEffect(quiet) { if (quiet) { delay(4000); shown = true } else shown = true }
    if (note == null || quiet && !shown) return
    Banner(note.text, modifier, if (quiet) Icons.WifiOff else Icons.CircleAlert, note.danger, if (note.signIn) "Sign in" to onSignIn else if (note.again) "Try now" to onAgain else null)
}

/** What the server did not accept, with the text that would be lost. */
@Composable
fun RefusedDialog(all: List<Refused>, onDismiss: (Long) -> Unit) {
    val r = all.firstOrNull() ?: return
    val context = LocalContext.current
    AlertDialog(
        {}, { TextButton("OK", { onDismiss(r.id) }) }, containerColor = look.level3,
        dismissButton = r.text?.let { { TextButton("Copy the text", { copy(context, it) }, kind = Kind.Ghost, icon = Icons.Copy) } },
        title = { Text(if (r.text != null) "Your message was not accepted" else "A change was undone") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text((r.name?.let { "$it: " } ?: "") + r.message)
                r.text?.let { SelectionContainer { Text(it, color = look.muted, maxLines = 12) } }
                if (all.size > 1) Text("${all.size - 1} more", color = look.muted, style = MaterialTheme.typography.bodySmall)
            }
        },
    )
}
