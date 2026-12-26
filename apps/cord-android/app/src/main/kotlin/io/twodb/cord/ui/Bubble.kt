package io.twodb.cord.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*

/** Six are offered first. */
val QUICK = listOf("👍", "❤️", "😂", "😮", "😢", "🙏")

/** What can be done with a message. The same object as long as the chat is open. */
class Actions(
    val menu: (MessageInfo) -> Unit, val react: (MessageInfo, String) -> Unit, val quote: (MessageInfo) -> Unit, val thread: (MessageInfo) -> Unit, val jump: (String) -> Unit, val view: (Attachment) -> Unit, val person: (String) -> Unit,
    val select: (MessageInfo) -> Unit,
)
/** What the chat says about its messages. */
@Immutable
data class Around(val group: Boolean, val inThread: Boolean, val writes: Boolean)

/** One message with everything around it. */
@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
fun Bubble(info: MessageInfo, first: Boolean, around: Around, state: Sent?, pinned: Boolean, marked: Boolean, selecting: Boolean, selected: Boolean, show: Shows, actions: Actions, modifier: Modifier = Modifier) {
    val c = cord
    val store = c.store
    // Names may come later than messages.
    val people = store.known.collectAsState().value.people
    val nameOf: NameOf = { people[it]?.name ?: "Somebody who left" }
    val m = info.message
    val mine = m.sender_id == store.me
    val sender = if (mine) "You" else nameOf(m.sender_id)
    val there = !m.deleted
    val written = m.kind == "text" || m.kind == "voice"
    val touch = LocalHapticFeedback.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    var moved by remember { mutableFloatStateOf(0f) }
    val back by animateColorAsState(if (marked || selected) look.ionDeep.copy(alpha = .18f) else Color.Transparent, tween(400), label = "marked")
    val custom = buildList {
        if (there && !selecting) {
            if (around.writes) add(CustomAccessibilityAction("Quote") { actions.quote(info); true })
            if (!around.inThread) add(CustomAccessibilityAction("Reply in thread") { actions.thread(info); true })
        }
    }
    val press = when {
        selecting -> Modifier.clickable(there && written, onClickLabel = if (selected) "Do not select" else "Select") { actions.select(info) }
        there -> Modifier.combinedClickable(null, null, onLongClickLabel = "Options", onLongClick = { touch.performHapticFeedback(HapticFeedbackType.LongPress); actions.menu(info) }) {}
        else -> Modifier
    }
    val swipe = if (!there || !around.writes || selecting) Modifier else Modifier.pointerInput(m.id, rtl) {
        val far = 56.dp.toPx()
        var told = false
        detectHorizontalDragGestures({ told = false }, { if (kotlin.math.abs(moved) >= far) actions.quote(info); moved = 0f }, { moved = 0f }) { change, by ->
            val next = (moved + by).let { if (rtl) it.coerceIn(-far * 1.3f, 0f) else it.coerceIn(0f, far * 1.3f) }
            if (next != moved) change.consume()
            moved = next
            if (!told && kotlin.math.abs(next) >= far) { told = true; touch.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) }
        }
    }
    Row(
        modifier.fillMaxWidth().background(back).then(press).then(swipe).semantics { contentDescription = "$sender, ${show.time(m.sent_at)}"; this.selected = selected; if (custom.isNotEmpty()) customActions = custom }
            .padding(start = 10.dp, end = 10.dp, top = if (first) 8.dp else 2.dp),
        if (mine) Arrangement.End else Arrangement.Start,
    ) {
        // For fingers; screen readers have the name above the text.
        if (around.group && !mine) Box(Modifier.width(38.dp)) { if (first) Face(m.sender_id, 30.dp, Modifier.clearAndSetSemantics {}.clip(CircleShape).clickable(!selecting) { actions.person(m.sender_id) }) }
        Column(Modifier.weight(1f, false).padding(start = if (mine) 40.dp else 0.dp, end = if (mine) 0.dp else 40.dp).graphicsLayer { translationX = moved }, horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
            val shape = RoundedCornerShape(topStart = if (first && !mine) 4.dp else 14.dp, topEnd = if (first && mine) 4.dp else 14.dp, bottomStart = 14.dp, bottomEnd = 14.dp)
            Column(Modifier.clip(shape).background(if (mine) look.bubble else look.level4).then(if (mine) Modifier else Modifier.border(1.dp, look.outline, shape))) {
                val side = Modifier.padding(horizontal = 11.dp)
                if (around.group && !mine && first) Row(Modifier.clickable(!selecting, onClickLabel = "About $sender") { actions.person(m.sender_id) }.then(side).padding(top = 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    Text(sender, color = toneOf(m.sender_id), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight(600), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    AgentTag(people[m.sender_id])
                }
                if (m.forwarded && there) Hint("Forwarded", Icons.Forward, side)
                if (m.thread_id != null && !around.inThread) Hint("In a thread", Icons.MessagesSquare, Modifier.clickable(!selecting) { actions.thread(info) }.then(side))
                val q = info.quote
                if (q != null && there) QuoteBox(if (q.sender == store.me) "You" else nameOf(q.sender), oneLine(q, nameOf), toneOf(q.sender), Modifier.padding(start = 6.dp, end = 6.dp, top = 6.dp).clickable(!selecting, onClickLabel = "Go to this message") { actions.jump(q.id) })
                if (there && m.kind == "text" && info.attachments.isNotEmpty()) Attachments(info, mine) { if (!selecting) actions.view(it) }
                val body = side.padding(top = 6.dp)
                when {
                    m.deleted -> Text("This message was deleted", body, look.muted, style = MaterialTheme.typography.bodyMedium, fontStyle = FontStyle.Italic)
                    m.kind == "call" && info.call != null -> Row(body, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon(if (info.call.video) Icons.Video else Icons.Phone, null, Modifier.size(16.dp), tint = look.muted); Text(callText(info.call, store.me)) }
                    m.kind == "voice" -> info.attachments.firstOrNull()?.let { VoiceView(it, mine, Modifier.padding(horizontal = 4.dp)) }
                    m.text.isNotEmpty() -> MarksView(m.text, store.me, nameOf, !selecting, actions.person, body)
                }
                Row(Modifier.align(Alignment.End).then(side).padding(top = 1.dp, bottom = 5.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                    m.via?.let { Tag(it) }
                    if (info.starred) Icon(Icons.Star, "Starred", Modifier.size(12.dp), tint = look.muted)
                    if (pinned) Icon(Icons.Pin, "Pinned", Modifier.size(12.dp), tint = look.muted)
                    if (m.edited_at != null && there) Text("edited", color = look.muted, style = MaterialTheme.typography.labelSmall)
                    Text(show.time(m.sent_at), color = look.muted, style = MaterialTheme.typography.labelSmall)
                    if (state != null && there && m.kind != "call") Ticks(state)
                }
            }
            if (info.reactions.isNotEmpty() && there) FlowRow(Modifier.padding(top = 2.dp), Arrangement.spacedBy(4.dp)) {
                for ((emoji, all) in info.reactions.groupBy { it.emoji }) {
                    val own = all.any { it.user_id == store.me }
                    val names = all.joinToString(", ") { if (it.user_id == store.me) "You" else nameOf(it.user_id) }
                    Row(
                        Modifier.minimumInteractiveComponentSize().clickable(!selecting, onClickLabel = if (own) "Take it back" else "React too") { actions.react(info, emoji) }.semantics(true) { contentDescription = "$emoji from $names" }.clip(CircleShape)
                            .background(if (own) look.ionDeep.copy(alpha = .2f) else look.level3).border(1.dp, if (own) look.ionDeep else look.outline, CircleShape).padding(horizontal = 8.dp, vertical = 3.dp).clearAndSetSemantics {},
                        Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
                    ) { Text(emoji, style = MaterialTheme.typography.bodyMedium); if (all.size > 1) Text(all.size.toString(), style = MaterialTheme.typography.labelMedium) }
                }
            }
            val t = info.thread
            if (t != null && t.replies > 0 && !around.inThread && m.thread_id == null) Row(Modifier.clip(RoundedCornerShape(10.dp)).clickable(!selecting, onClickLabel = "Open the thread") { actions.thread(info) }.heightIn(min = 40.dp).padding(horizontal = 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) { for (p in t.people) Face(p, 20.dp) }
                Text(repliesText(t.replies), color = look.ionDeep, style = MaterialTheme.typography.labelMedium)
                Text(show.short(t.last_at), color = look.muted, style = MaterialTheme.typography.labelSmall)
                if (t.unread > 0) Tag("${t.unread} new", strong = true)
            }
        }
    }
}
@Composable
private fun Hint(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, modifier: Modifier) = Row(modifier.padding(top = 5.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
    Icon(icon, null, Modifier.size(12.dp), tint = look.muted)
    Text(text, color = look.muted, style = MaterialTheme.typography.labelSmall)
}
@Composable
fun QuoteBox(name: String, text: String, tone: Color, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) = Row(modifier.clip(RoundedCornerShape(8.dp)).background(look.ink.copy(alpha = .05f)).height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.width(3.dp).fillMaxHeight().background(tone))
    Column(Modifier.weight(1f, action != null).padding(horizontal = 8.dp, vertical = 5.dp)) {
        Text(name, color = tone, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight(600), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(text, color = look.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
    action?.invoke()
}
/** In the middle: a day, or what has happened. */
@Composable
fun Divider(text: String, modifier: Modifier = Modifier, new: Boolean = false) = Box(modifier.fillMaxWidth().padding(vertical = 8.dp, horizontal = 24.dp), contentAlignment = Alignment.Center) {
    Text(text, Modifier.clip(CircleShape).background(if (new) look.ionDeep else look.level3).padding(horizontal = 12.dp, vertical = 4.dp), if (new) look.onIon else look.muted, style = MaterialTheme.typography.labelMedium, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
}
