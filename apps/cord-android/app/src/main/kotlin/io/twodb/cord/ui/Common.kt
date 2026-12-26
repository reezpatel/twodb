package io.twodb.cord.ui

import android.text.format.DateFormat
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

val LocalCord = staticCompositionLocalOf<CordSession> { error("no workspace") }
val cord: CordSession @Composable @ReadOnlyComposable get() = LocalCord.current

@Composable
fun rememberShows(): Shows {
    val known by cord.store.known.collectAsState()
    val context = LocalContext.current
    val zone = known.preference?.time_zone
    val now = LocalConfiguration.current
    return remember(zone, now) { Shows(zoneOf(zone), now.locales[0], DateFormat.is24HourFormat(context)) }
}

/** Does something and says so if it did not work. It goes on if the screen is left. */
class Doing(private val c: CordSession, private val toasts: Toasts) {
    fun run(done: String? = null, work: suspend Store.() -> Unit) { c.scope.launchCatching({ toasts.wrong(it) }) { c.store.work(); done?.let(toasts::say) } }
}
@Composable fun rememberDoing(): Doing { val c = cord; val t = LocalToasts.current; return remember(c, t) { Doing(c, t) } }

/** The same person always has the same color. */
@Composable @ReadOnlyComposable
fun toneOf(id: String): Color = when (id.fold(7) { n, x -> n * 31 + x.code }.toUInt() % 5u) { 0u -> look.ionDeep; 1u -> look.success; 2u -> look.warning; 3u -> look.danger; else -> look.ink }

@Composable
fun Face(id: String, size: Dp, modifier: Modifier = Modifier, online: Boolean = false) {
    val c = cord
    val known by c.store.known.collectAsState()
    val presence by c.store.presence.collectAsState()
    val p = known.people[id]
    val picture by rememberPicture(c.pictures, p?.at, "small", with(LocalDensity.current) { size.roundToPx() })
    Avatar(p?.name ?: "?", picture, modifier, size, online = online && presence[id]?.online == true)
}
@Composable
fun ChatFace(chat: ChatInfo, size: Dp, modifier: Modifier = Modifier, online: Boolean = false) {
    val c = cord
    val other = chat.other(c.store.me)
    if (!chat.group) { Face(other.orEmpty(), size, modifier, online); return }
    val picture by rememberPicture(c.pictures, chat.chat.at, "small", with(LocalDensity.current) { size.roundToPx() })
    Avatar(chat.chat.title, picture, modifier, size, square = true)
}
@Composable fun titleOf(chat: ChatInfo): String { val c = cord; val k by c.store.known.collectAsState(); return title(chat, c.store.me, k) }
fun title(chat: ChatInfo, me: String, k: Known): String = if (chat.group) chat.chat.title else k.people[chat.other(me)]?.name ?: "Somebody who left"
/** Whether the user may write here, and if not, why. */
fun mayNotWrite(c: ChatInfo, me: String, k: Known): String? = when {
    c.chat.who_writes == "admins" && !c.admin(me) -> "Only the admins write in this group."
    !c.group && k.people[c.other(me)]?.active != true -> "This person is not in the workspace any more."
    else -> null
}

@Composable
fun Ticks(state: Sent, modifier: Modifier = Modifier) = Icon(
    when (state) { Sent.Waiting -> Icons.Clock; Sent.Sent -> Icons.Check; else -> Icons.CheckCheck }, state.label, modifier.size(14.dp), tint = if (state == Sent.Read) look.ionDeep else look.muted,
)

/** A list of messages that loads more near its end. */
@Composable
fun PagesList(pages: Pages, modifier: Modifier = Modifier, list: LazyListState = rememberLazyListState(), empty: @Composable () -> Unit, content: LazyListScope.(List<MessageInfo>) -> Unit) {
    val s by pages.state.collectAsState()
    val version by cord.store.version.collectAsState()
    LaunchedEffect(pages, version) { delay(if (s.loading) 0 else 300); pages.reload() }
    LaunchedEffect(pages, list) {
        snapshotFlow { list.layoutInfo.run { (visibleItemsInfo.lastOrNull()?.index ?: 0) >= totalItemsCount - 10 } to pages.state.value.messages.size }.distinctUntilChanged().collectLatest { (near, _) -> if (near) pages.more() }
    }
    when {
        s.error != null && s.messages.isEmpty() -> Empty(s.error!!, modifier, Icons.CircleAlert, action = { TextButton("Try again", { pages.reload() }, kind = Kind.Secondary) })
        s.messages.isEmpty() && s.loading -> Loading(modifier)
        s.messages.isEmpty() -> Box(modifier.fillMaxWidth()) { empty() }
        else -> LazyColumn(modifier, list) { content(s.messages) }
    }
}
@Composable
fun rememberPages(vararg keys: Any?, load: suspend Store.(String?, Int) -> Page): Pages {
    val c = cord
    val scope = rememberCoroutineScope()
    return remember(c, *keys) { Pages(scope) { after, count -> c.store.load(after, count) } }
}
@Composable fun Loading(modifier: Modifier = Modifier) = Row(modifier.fillMaxWidth().padding(24.dp), Arrangement.Center, Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(22.dp).semantics { contentDescription = "Loading" }, look.muted, strokeWidth = 2.dp) }

/** Messages from different chats; each leads to its place. */
fun LazyListScope.messageRows(messages: List<MessageInfo>, actions: (@Composable (MessageInfo) -> Unit)? = null) = items(messages.size, { messages[it].message.id }) { i ->
    val c = cord
    val known by c.store.known.collectAsState()
    val m = messages[i]
    val chat = known.chats[m.message.chat_id]
    val mine = m.message.sender_id == c.store.me
    val who = if (mine) "You" else c.store.nameOf(m.message.sender_id)
    val where = chat?.let { title(it, c.store.me, known) }.orEmpty()
    OpenRow(
        if (chat?.group == true) "$who in $where" else if (mine) "You to $where" else who, { c.nav.go(Route.to(m.message)) }, Modifier.animateItem(), oneLine(m, c.store::nameOf), 2, { Face(m.message.sender_id, 40.dp) }, rememberShows().short(m.message.sent_at),
        actions = actions?.let { a -> { a(m) } },
    )
}
/** Redraws from time to time, for what depends on the clock. Not while nobody sees it. */
@Composable
fun rememberNow(every: Long = 60_000): Long {
    val seen by cord.kit.onScreen.collectAsState()
    return produceState(System.currentTimeMillis(), seen, every) { while (seen) { value = System.currentTimeMillis(); delay(every) } }.value
}
