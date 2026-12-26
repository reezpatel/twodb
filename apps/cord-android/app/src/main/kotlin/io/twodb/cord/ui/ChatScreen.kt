package io.twodb.cord.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch

/** `/chat/:id` and `/chat/:id/thread/:thread` */
@Composable
fun ChatScreen(route: Route.Talk) {
    val c = cord
    val known by c.store.known.collectAsState()
    val chat = known.chats[route.place.chat]
    if (chat == null) {
        Column(Modifier.fillMaxSize()) {
            Head("Chat", onBack = { c.nav.back() })
            if (known.ready) Empty("This chat is not there", text = "It was deleted, or you are not in it any more.") { TextButton("To the chats", { c.nav.go(Route.Chats) }) } else Loading()
        }
        return
    }
    val talk = remember(route.place) { c.talk(route.place) }
    val toasts = LocalToasts.current
    SideEffect { talk.say = toasts::say; talk.elsewhere = c.nav::go }
    LaunchedEffect(talk, route.at) {
        talk.open(route.at)
        // Done once, so coming back to this screen does not jump again.
        if (route.at != null && c.nav.now == route) c.nav.replace(route.copy(at = null))
    }
    var over by remember(talk) { mutableStateOf<Over?>(null) }
    val close = { over = null }
    when (val o = over) {
        is Over.View -> Viewer(o.start, o.all, close)
        is Over.Send -> ForwardScreen(o.messages, { talk.selectNothing() }, close)
        else -> Conversation(talk, chat) { over = it }
    }
}
/** What takes the whole screen for a while. */
private sealed interface Over {
    data class View(val start: Attachment, val all: List<Pair<Attachment, Message>>) : Over
    data class Send(val messages: List<MessageInfo>) : Over
}
private data class Ask(val menu: MessageInfo? = null, val emoji: MessageInfo? = null, val remove: List<MessageInfo>? = null, val details: MessageInfo? = null)

@Composable
private fun Conversation(talk: Talk, chat: ChatInfo, onOver: (Over) -> Unit) {
    val c = cord
    val store = c.store
    val place = talk.place
    val known by store.known.collectAsState()
    val part = store.places.collectAsState().value[place.key] ?: Loaded()
    val typing by store.typing.collectAsState()
    val s by talk.state.collectAsState()
    val context = LocalContext.current
    val toasts = LocalToasts.current
    val focus = remember { FocusRequester() }
    var ask by remember { mutableStateOf(Ask()) }
    val nameOf: NameOf = { known.people[it]?.name ?: "Somebody who left" }
    val writeNot = mayNotWrite(chat, store.me, known)
    val nowChat by rememberUpdatedState(chat)
    val nowPart by rememberUpdatedState(part)
    val actions = remember(talk) {
        Actions(
            menu = { ask = Ask(menu = it) },
            react = { m, e -> Emojis.used(context, e); talk.change { react(m, e) } },
            quote = talk::quote,
            thread = { c.nav.go(Route.Talk(Place(it.message.chat_id, it.message.thread_id ?: it.message.id))) },
            jump = talk::jump,
            view = { a -> onOver(Over.View(a, nowPart.messages.flatMap { m -> m.attachments.filter { it.isMedia }.map { it to m.message } })) },
            person = { c.nav.go(Route.Who(it)) },
            select = { talk.select(it.message.id) },
        )
    }
    val chosen = part.messages.filter { it.message.id in s.selected }
    BackHandler(s.selected.isNotEmpty()) { talk.selectNothing() }
    Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
        if (place.thread == null) ChatHead(chat, known) else ThreadHead(chat, known, part.top, talk)
        if (place.thread == null) Pins(chat, talk, nameOf, writeNot == null)
        else if (part.top != null && part.before) Line(Icons.MessagesSquare, "${nameOf(part.top.message.sender_id)}: ${oneLine(part.top, nameOf).ifEmpty { "File" }}", "Go to the first message", { talk.jump(place.thread) })
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                part.error != null -> Empty(part.error, icon = Icons.CircleAlert) { TextButton("Try again", talk::toEnd) }
                part.loading && part.messages.isEmpty() -> Loading()
                part.messages.isEmpty() -> Empty("Nothing here yet", Modifier.align(Alignment.Center), text = writeNot ?: "Write the first message.")
                else -> Messages(talk, chat, known, part, s, writeNot == null, actions)
            }
        }
        val names = typing[place.key]?.map(nameOf)
        if (!names.isNullOrEmpty()) Text(typingText(names), Modifier.padding(horizontal = 16.dp, vertical = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }, look.muted, style = MaterialTheme.typography.bodySmall)
        if (s.selected.isNotEmpty()) SelectedBar(chosen, chat, talk, { onOver(Over.Send(chosen)) }) { ask = Ask(remove = chosen) }
        else if (writeNot != null) { HorizontalDivider(color = look.outline); Text(writeNot, Modifier.fillMaxWidth().padding(16.dp), look.muted, textAlign = androidx.compose.ui.text.style.TextAlign.Center) }
        else Composer(talk, chat, focus)
    }
    val none = { ask = Ask() }
    ask.menu?.let { m ->
        // As it is now, not as it was when the menu was opened.
        val now = part.messages.firstOrNull { it.message.id == m.message.id } ?: m
        MessageMenu(
            now, talk, chat, writeNot == null, none, { ask = Ask(emoji = now) }, { onOver(Over.Send(listOf(now))) }, { ask = Ask(remove = listOf(now)) }, { ask = Ask(details = now) }, actions,
            { copy(context, withNames(now.message.text, known.people.values.map { Named(it.id, it.name) })); toasts.say("Copied") }, { talk.edit(now, nowChat) },
        )
    }
    ask.emoji?.let { m -> EmojiSheet(none, QUICK) { e -> none(); actions.react(m, e) } }
    ask.remove?.let { DeleteDialog(it, none) { talk.selectNothing() } }
    ask.details?.let { d -> DetailsDialog(part.messages.firstOrNull { it.message.id == d.message.id } ?: d, chat, none) }
}

@Composable
private fun ChatHead(chat: ChatInfo, known: Known) {
    val c = cord
    val me = c.store.me
    val presence by c.store.presence.collectAsState()
    val typing by c.store.typing.collectAsState()
    val doing = rememberDoing()
    val now = rememberNow()
    var menu by remember { mutableStateOf(false) }
    var clearing by remember { mutableStateOf(false) }
    val here = chat.members.count { it.user_id != me && presence[it.user_id]?.online == true }
    val about = typing[chat.id]?.takeIf { it.isNotEmpty() }?.let { t -> typingText(t.map { c.store.nameOf(it).substringBefore(' ') }) }
        ?: if (chat.group) (if (chat.members.size == 1) "Only you" else "${chat.members.size} members" + if (here > 0) ", $here online" else "") else seenLine(presence[chat.other(me)], rememberShows(), now)
    Head(title(chat, me, known), about = about, onBack = { c.nav.back() }, face = { ChatFace(chat, 38.dp, online = true) }, onTitle = { c.nav.go(Route.Info(chat.id)) }, titleLabel = "About this chat") {
        if (chat.muted(now)) IconButton("Muted. Unmute", Icons.BellOff, { doing.run("Notifications are on again") { saveMine(chat.id) { it.copy(muted_until = null) } } })
        Box {
            IconButton("Options of this chat", Icons.EllipsisVertical, { menu = true })
            DropdownMenu(menu, { menu = false }, containerColor = look.level3) {
                MenuItem("Search in this chat", Icons.Search) { menu = false; c.nav.go(Route.Search(chat = chat.id)) }
                ChatMenu(chat, now, { menu = false }, { clearing = true })
            }
        }
    }
    if (clearing) ClearDialog(chat.id) { clearing = false }
}
@Composable
private fun ThreadHead(chat: ChatInfo, known: Known, top: MessageInfo?, talk: Talk) {
    val c = cord
    val doing = rememberDoing()
    val follows = top?.thread?.follows == true
    Head("Thread", about = title(chat, c.store.me, known), onBack = { c.nav.back() }) {
        if (top != null) IconButton(if (follows) "Do not follow this thread" else "Follow this thread", if (follows) Icons.Bell else Icons.BellOff, {
            doing.run(if (follows) "You are not told about new replies any more" else "You are told about new replies") { followThread(talk.place.thread!!, !follows) }
        })
    }
}

/** One line above the messages that leads somewhere. */
@Composable
private fun Line(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String, label: String, onOpen: () -> Unit, action: (@Composable () -> Unit)? = null) = Row(
    Modifier.fillMaxWidth().background(look.level3).clickable(onClickLabel = label, onClick = onOpen).heightIn(min = 48.dp).padding(start = 14.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
) {
    Icon(icon, null, Modifier.size(16.dp), tint = look.muted)
    Text(text, Modifier.weight(1f).padding(vertical = 6.dp), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    action?.invoke()
}
@Composable
private fun Pins(chat: ChatInfo, talk: Talk, nameOf: NameOf, writes: Boolean) {
    val pins = chat.pins
    var at by rememberSaveable { mutableIntStateOf(0) }
    val doing = rememberDoing()
    val p = pins.getOrNull(at % pins.size.coerceAtLeast(1)) ?: return
    Line(Icons.Pin, "${nameOf(p.sender)}: ${oneLine(p, nameOf)}", "Go to the pinned message" + if (pins.size > 1) " ${at % pins.size + 1} of ${pins.size}" else "", { talk.jump(p.id); at = (at + 1) % pins.size }) {
        if (writes) IconButton("Unpin for everybody", Icons.X, { doing.run { pin(p.id, false) } })
    }
}
@Composable
private fun SelectedBar(chosen: List<MessageInfo>, chat: ChatInfo, talk: Talk, onForward: () -> Unit, onDelete: () -> Unit) {
    val me = cord.store.me
    HorizontalDivider(color = look.outline)
    Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton("Select nothing", Icons.X, talk::selectNothing)
        Text("${chosen.size} selected", Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite })
        IconButton("Star them", Icons.Star, { talk.change { for (m in chosen) star(m.message.id, true) }; talk.selectNothing() })
        IconButton("Forward them", Icons.Forward, onForward)
        IconButton("Delete them for everybody", Icons.Trash2, onDelete, enabled = chat.admin(me) || chosen.all { it.message.sender_id == me }, tint = look.danger)
    }
}

//== The messages
/** How far up the end of the list is from the bottom of the screen. */
private val LazyListState.atEnd get() = firstVisibleItemIndex == 0 && firstVisibleItemScrollOffset < 80

@Composable
private fun Messages(talk: Talk, chat: ChatInfo, known: Known, part: Loaded, s: Talk.State, writes: Boolean, actions: Actions) {
    val c = cord
    val store = c.store
    val place = talk.place
    val show = rememberShows()
    val scope = rememberCoroutineScope()
    // The newest first, as the list grows from the bottom. So older ones that come later move nothing.
    val list = remember(part.messages, show, s.newAfter) { entries(part.messages, show, store.me, s.newAfter).asReversed() }
    val nowList by rememberUpdatedState(list)
    val nowPart by rememberUpdatedState(part)
    val state = remember(talk) { val l = talk.left; LazyListState(l?.let { (key, _) -> list.indexOfFirst { it.key == key } }?.coerceAtLeast(0) ?: 0, l?.second ?: 0) }
    DisposableEffect(state) { onDispose { nowList.getOrNull(state.firstVisibleItemIndex)?.let { talk.left = it.key to state.firstVisibleItemScrollOffset } } }

    // A new message at the end pushes the others up, unless somebody reads further above.
    val last = remember(talk) { object { var key: String? = null; var after = false } }
    val newest = list.firstOrNull()?.key
    if (newest != last.key) {
        if (last.key != null && !last.after && state.atEnd && talk.went == (s.goTo?.turn ?: 0)) state.requestScrollToItem(0)
        last.key = newest
    }
    last.after = part.after

    LaunchedEffect(s.goTo?.turn) {
        val to = s.goTo ?: return@LaunchedEffect
        if (talk.went == to.turn) return@LaunchedEffect
        val i = if (to.key == "end") 0 else snapshotFlow { nowList.indexOfFirst { it.key == to.key } }.let { found ->
            // What is said to be new may be only what others did, which has no line.
            if (to.key == "new") found.first().coerceAtLeast(0) else kotlinx.coroutines.withTimeoutOrNull(2000) { found.first { it >= 0 } } ?: 0
        }
        state.scrollToItem(i)
        if (i > 0 && to.key != "end") {
            val info = state.layoutInfo
            val size = info.visibleItemsInfo.firstOrNull { it.index == i }?.size ?: 0
            val room = info.viewportSize.height - size
            // Those that are new begin at the top; what was looked for is in the middle.
            if (room > 0) state.scrollToItem(i, -(if (to.center) room / 2 else room))
        }
        talk.went = to.turn
    }
    LaunchedEffect(state) {
        snapshotFlow {
            val seen = state.layoutInfo.visibleItemsInfo
            Triple(seen.firstOrNull()?.index ?: 0, seen.lastOrNull()?.index ?: 0, nowPart)
        }.distinctUntilChanged().conflate().collect { (first, end, p) ->
            if (talk.went == 0) return@collect
            if (p.before && end >= nowList.size - 20) store.older(place)
            if (p.after && first < 20) store.newer(place)
        }
    }
    val seen by c.kit.onScreen.collectAsState()
    LaunchedEffect(state, seen) {
        if (seen) snapshotFlow {
            // Its end has to be on the screen, or a long message would count as read at its first line.
            val all = state.layoutInfo.visibleItemsInfo
            val i = all.firstOrNull { it.offset >= -24 }?.index ?: all.firstOrNull()?.let { it.index + 1 } ?: return@snapshotFlow 0L
            // Until the first scrolling, it is at the end, which nobody has seen.
            if (talk.went == 0 || state.layoutInfo.totalItemsCount != nowList.size) 0L else numberFrom(nowList, i)
        }.distinctUntilChanged().collect { if (it > 0) store.seen(place, it) }
    }

    val pinned = remember(chat.pins) { chat.pins.map { it.id }.toSet() }
    val around = remember(chat.group, place.thread, writes) { Around(chat.group || place.thread != null, place.thread != null, writes) }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize().semantics { contentDescription = "Messages" }, state, PaddingValues(vertical = 8.dp), reverseLayout = true) {
            itemsIndexed(list, { _, e -> e.key }, { _, e -> e::class }) { _, e ->
                when (e) {
                    is DayEntry -> Divider(show.day(e.day))
                    NewEntry -> Divider("New messages", new = true)
                    is NoticeEntry -> Divider(noticeText(e.info.message, store.me, store::nameOf))
                    is MessageEntry -> Column {
                        val m = e.info.message
                        Bubble(e.info, e.first, around, if (m.sender_id == store.me) sentState(m, chat, known.people) else null, m.id in pinned, s.marked == m.id, s.selected.isNotEmpty(), m.id in s.selected, show, actions)
                        if (m.id == place.thread) Divider(repliesText(e.info.thread?.replies ?: 0))
                    }
                }
            }
        }
        val low = if (place.thread == null) (chat.mine?.cleared ?: 0) + 1 else part.top?.message?.number ?: 1
        val high = maxOf(chat.last?.message?.number ?: 0, part.messages.lastOrNull { it.message.number != null }?.message?.number ?: 0)
        if (high - low > 100) ScrollBar(state, { i -> numberFrom(nowList, i) }, low, high, { n -> nowPart.messages.lastOrNull { (it.message.number ?: Long.MAX_VALUE) <= n }?.let { show.short(it.message.sent_at) }.orEmpty() }, talk::pull, Modifier.align(Alignment.CenterEnd))
        val away by remember(state) { derivedStateOf { state.firstVisibleItemIndex > 3 || nowPart.after } }
        val news = if (place.thread == null) chat.unread else part.top?.thread?.unread ?: 0
        androidx.compose.animation.AnimatedVisibility(away, Modifier.align(Alignment.BottomEnd).padding(12.dp), fadeIn(), fadeOut()) {
            Box {
                IconButton(if (news > 0) "To the newest message, $news new" else "To the newest message", Icons.ArrowDown, { if (part.after) talk.toEnd() else scope.launch { if (state.firstVisibleItemIndex > 40) state.scrollToItem(40); state.animateScrollToItem(0) } }, Modifier.background(look.level4, CircleShape).border(1.dp, look.outline, CircleShape))
                if (news > 0) Count(news, Modifier.align(Alignment.TopCenter).offset(y = (-8).dp).clearAndSetSemantics {})
            }
        }
    }
}
/** The number of the message at [i], or of the next older one. The newest is first. */
fun numberFrom(list: List<Entry>, i: Int): Long {
    for (k in i.coerceAtLeast(0) until list.size) when (val e = list[k]) { is MessageEntry -> e.info.message.number?.let { return it }; is NoticeEntry -> e.info.message.number?.let { return it }; else -> {} }
    return 0
}

/** For very long chats: pulled, it shows any time at once. It appears while somebody scrolls. */
@Composable
private fun ScrollBar(state: LazyListState, numberAt: (Int) -> Long, low: Long, high: Long, dayOf: (Long) -> String, onPull: (Long) -> Unit, modifier: Modifier) {
    var pulled by remember { mutableStateOf<Float?>(null) }
    var height by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    val thumb = with(density) { 48.dp.toPx() }
    val shown by produceState(false, state.isScrollInProgress, pulled != null) { if (state.isScrollInProgress || pulled != null) value = true else { delay(1500); value = false } }
    val number by remember(state) { derivedStateOf { numberAt(state.firstVisibleItemIndex) } }
    // 0 is the oldest, at the top.
    val part = pulled ?: ((number - low).toFloat() / (high - low)).coerceIn(0f, 1f)
    val (nowPart, nowPull) = rememberUpdatedState(part) to rememberUpdatedState(onPull)
    val bounds by rememberUpdatedState(low to high)
    AnimatedVisibility(shown, modifier.fillMaxHeight(), fadeIn(), fadeOut()) {
        Box(Modifier.fillMaxHeight().width(160.dp).onSizeChanged { height = it.height }.clearAndSetSemantics {}, Alignment.TopEnd) {
            Row(Modifier.offset { IntOffset(0, ((height - thumb) * part).toInt().coerceAtLeast(0)) }.height(48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                val at = low + (part * (high - low)).toLong()
                if (pulled != null) Text(dayOf(at), Modifier.clip(CircleShape).background(look.ink).padding(horizontal = 12.dp, vertical = 6.dp), look.paper, style = MaterialTheme.typography.labelMedium)
                Box(Modifier.size(28.dp, 48.dp).pointerInput(Unit) {
                    detectVerticalDragGestures({ _: Offset -> pulled = nowPart.value }, { pulled = null }, { pulled = null }) { change, by ->
                        change.consume()
                        val next = ((pulled ?: nowPart.value) + by / (height - thumb).coerceAtLeast(1f)).coerceIn(0f, 1f)
                        pulled = next
                        nowPull.value(bounds.first + (next * (bounds.second - bounds.first)).toLong())
                    }
                }, Alignment.CenterEnd) { Box(Modifier.padding(end = 4.dp).size(if (pulled != null) 8.dp else 6.dp, 44.dp).background(if (pulled != null) look.ink else look.strongOutline, CircleShape)) }
            }
        }
    }
}
