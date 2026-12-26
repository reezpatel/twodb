package io.twodb.engage.ui

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.graphics.toColorInt
import io.twodb.engage.*
import io.twodb.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.serialization.encodeToString
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

val LocalEngage = staticCompositionLocalOf<EngageSession> { error("no workspace") }
val engage: EngageSession @Composable @ReadOnlyComposable get() = LocalEngage.current
/** Opens the menu at the side. */
val LocalMenu = staticCompositionLocalOf<() -> Unit> { {} }

@Composable fun known(): Known = engage.store.known.collectAsState().value
@Composable
fun rememberShows(): Shows {
    val zone = known().start.preference?.time_zone
    val context = LocalContext.current
    val now = LocalConfiguration.current
    return remember(zone, now) { Shows(zoneOf(zone), now.locales[0], DateFormat.is24HourFormat(context)) }
}
/** Redraws from time to time, for what depends on the clock. Not while nobody sees it. */
@Composable
fun rememberNow(every: Long = MINUTE): Long {
    val seen by engage.kit.onScreen.collectAsState()
    return produceState(System.currentTimeMillis(), seen, every) { while (seen) { value = System.currentTimeMillis(); delay(every) } }.value
}
/** Like `rememberSaveable`, for everything that can be written as JSON. What was typed stays when the phone is turned. */
@Composable
inline fun <reified T> rememberKept(vararg keys: Any?, noinline first: () -> T): MutableState<T> =
    rememberSaveable(*keys, stateSaver = remember { Saver<T, String>({ KitJson.encodeToString(it) }, { KitJson.decodeFromString<T>(it) }) }) { mutableStateOf(first()) }

//== What Rust gives
class Live<T>(val data: T?, val ready: Boolean, val error: String?, val again: () -> Unit)
/** Asks, and asks again after each change in these areas. */
@Composable
fun <T> rememberLive(areas: List<Area>, vararg keys: Any?, load: suspend Store.() -> T): Live<T> {
    val c = engage
    val versions = areas.map { c.store.version(it).collectAsState().value }
    var again by remember { mutableIntStateOf(0) }
    val state = remember(c, *keys) { mutableStateOf(Triple<T?, Boolean, String?>(null, false, null)) }
    LaunchedEffect(c, versions, again, *keys) {
        if (state.value.second) delay(50)
        state.value = try { Triple(c.store.load(), true, null) } catch (e: BridgeException) { state.value.copy(third = e.reason) }
    }
    return Live(state.value.first, state.value.second, state.value.third) { again++ }
}
@Composable
fun <T> Loaded(of: Live<T>, modifier: Modifier = Modifier, content: @Composable (T) -> Unit) = when {
    of.ready -> @Suppress("UNCHECKED_CAST") content(of.data as T)
    of.error != null -> Empty("It cannot be shown", modifier, Icons.CircleAlert, of.error) { TextButton("Try again", of.again, kind = Kind.Secondary) }
    else -> Loading(modifier)
}
@Composable fun Loading(modifier: Modifier = Modifier) = Row(modifier.fillMaxWidth().padding(24.dp), Arrangement.Center, Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(22.dp).semantics { contentDescription = "Loading" }, look.muted, strokeWidth = 2.dp) }

@Composable
fun <T> rememberPages(vararg keys: Any?, keyOf: (T) -> Any, load: suspend Store.(String?, Int) -> Pair<List<T>, String?>): Pages<T> {
    val c = engage
    val scope = rememberCoroutineScope()
    return remember(c, *keys) { Pages(scope, keyOf) { after, count -> c.store.load(after, count) } }
}
/** A list that loads more near its end, and again after a change. */
@Composable
fun <T> PagesList(pages: Pages<T>, area: Area, modifier: Modifier = Modifier, list: LazyListState = rememberLazyListState(), empty: @Composable () -> Unit, content: LazyListScope.(List<T>) -> Unit) {
    val s by pages.state.collectAsState()
    val version by engage.store.version(area).collectAsState()
    LaunchedEffect(pages, version) { pages.reload() }
    LaunchedEffect(pages, list) {
        snapshotFlow { list.layoutInfo.run { (visibleItemsInfo.lastOrNull()?.index ?: 0) >= totalItemsCount - 10 } to pages.state.value.all.size }.distinctUntilChanged().collectLatest { (near, _) -> if (near) pages.more() }
    }
    when {
        s.all.isEmpty() && s.error != null -> Empty(s.error!!, modifier, Icons.CircleAlert)
        s.all.isEmpty() && s.loading -> Loading(modifier)
        // So that pulling works there too.
        s.all.isEmpty() -> LazyColumn(modifier.fillMaxSize()) { item { Box(Modifier.fillParentMaxSize(), Alignment.Center) { empty() } } }
        else -> LazyColumn(modifier.fillMaxSize(), list, PaddingValues(bottom = 96.dp)) { content(s.all) }
    }
}

//== Colors
/** For labels, calendars and accounts, as on the web. */
val PALETTE = linkedMapOf("#4f63ad" to "Blue", "#2f8f9d" to "Teal", "#3f8a5c" to "Green", "#8a8f2f" to "Olive", "#b4791f" to "Amber", "#c4603a" to "Orange", "#c8323f" to "Red", "#b14a86" to "Pink", "#7d56b5" to "Violet", "#71717a" to "Gray")
/** Colors can come from other people, and be anything. */
fun colorOf(text: String?): Color = Color((text?.takeIf { Regex("^#[0-9a-fA-F]{6}$").matches(it) } ?: text?.takeIf { Regex("^#[0-9a-fA-F]{3}$").matches(it) }?.let { t -> "#" + t.drop(1).map { "$it$it" }.joinToString("") } ?: "#71717a").toColorInt())
@Composable fun ColorDot(color: String?, modifier: Modifier = Modifier) = Box(modifier.size(10.dp).background(colorOf(color), CircleShape))
@Composable
fun ColorPicker(value: String, onChange: (String) -> Unit) = Column {
    Text("Color", style = MaterialTheme.typography.bodyMedium)
    val all = (if (value in PALETTE) emptyMap() else mapOf(value to "Now")) + PALETTE
    FlowRow(Modifier.selectableGroup().semantics { contentDescription = "Color" }) {
        for ((c, name) in all) Box(Modifier.size(48.dp).selectable(c == value, role = Role.RadioButton) { onChange(c) }.semantics { contentDescription = name }, Alignment.Center) {
            Box(Modifier.size(32.dp).border(2.dp, if (c == value) look.ink else Color.Transparent, CircleShape).padding(5.dp).background(colorOf(c), CircleShape))
        }
    }
}
@Composable
fun LabelTag(l: Label, modifier: Modifier = Modifier, onRemove: (() -> Unit)? = null) = Row(modifier.clip(RoundedCornerShape(4.dp)).background(colorOf(l.color).copy(alpha = .2f)).padding(start = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(l.name, Modifier.padding(vertical = 1.dp).padding(end = 6.dp), look.ink, style = MaterialTheme.typography.labelSmall, maxLines = 1)
    if (onRemove != null) IconButton("Remove the label ${l.name}", Icons.X, onRemove)
}

//== Forms
/** A form over the whole screen. It stays open, with the reason, if [run] does not work. */
@Composable
fun FormDialog(title: String, submit: String, onClose: () -> Unit, enabled: Boolean = true, problem: String? = null, danger: Boolean = false, run: (suspend () -> Unit)?, content: @Composable ColumnScope.() -> Unit) {
    val work = rememberWork()
    Dialog({ if (!work.busy) onClose() }, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize(), color = look.paper, contentColor = look.ink) {
            Column(Modifier.imePadding()) {
                Head(title, onBack = { if (!work.busy) onClose() }) { if (run != null) TextButton(submit, { work.go { run(); onClose() } }, Modifier.padding(end = 8.dp), kind = if (danger) Kind.Danger else Kind.Primary, enabled = enabled, busy = work.busy) }
                (work.error ?: problem)?.let { Text(it, Modifier.fillMaxWidth().background(look.level3).padding(16.dp, 10.dp).semantics { liveRegion = LiveRegionMode.Assertive }, look.danger, style = MaterialTheme.typography.bodyMedium) }
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp), Arrangement.spacedBy(14.dp), content = content)
            }
        }
    }
}
@Composable
fun Hint(text: String, danger: Boolean = false) = Text(text, color = if (danger) look.danger else look.muted, style = MaterialTheme.typography.bodySmall)
@Composable
fun TextDialog(title: String, label: String, submit: String, start: String, onClose: () -> Unit, run: suspend (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf(start) }
    FormDialog(title, submit, onClose, text.isNotBlank(), run = { run(text.trim()) }) { Field(text, { text = it.take(100) }, label, showLabel = true) }
}
@Composable
fun DateField(label: String, value: LocalDate, onChange: (LocalDate) -> Unit, modifier: Modifier = Modifier) {
    var open by rememberSaveable { mutableStateOf(false) }
    PickRow(label, rememberShows().day(value), { open = true }, modifier)
    if (open) DayDialog(value, { open = false }, onChange)
}
@Composable
fun DayDialog(value: LocalDate, onClose: () -> Unit, onChange: (LocalDate) -> Unit) {
    val s = rememberDatePickerState(dayUtc(value))
    DatePickerDialog(onClose, { TextButton("OK", { s.selectedDateMillis?.let { onChange(utcDay(it)) }; onClose() }) }, dismissButton = { TextButton("Cancel", onClose, kind = Kind.Ghost) }) { DatePicker(s, Modifier.verticalScroll(rememberScrollState())) }
}
@Composable
fun TimeField(label: String, value: LocalTime, onChange: (LocalTime) -> Unit, modifier: Modifier = Modifier) {
    var open by rememberSaveable { mutableStateOf(false) }
    PickRow(label, Shows(ZoneId.of("UTC"), LocalConfiguration.current.locales[0], DateFormat.is24HourFormat(LocalContext.current)).time(value.toSecondOfDay() * 1000L), { open = true }, modifier)
    if (!open) return
    val s = rememberTimePickerState(value.hour, value.minute, DateFormat.is24HourFormat(LocalContext.current))
    AlertDialog({ open = false }, { TextButton("OK", { onChange(LocalTime.of(s.hour, s.minute)); open = false }) }, dismissButton = { TextButton("Cancel", { open = false }, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text(label) }, text = { TimePicker(s, Modifier.verticalScroll(rememberScrollState())) })
}
@Composable
private fun PickRow(label: String, value: String, onClick: () -> Unit, modifier: Modifier) = Column(modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(role = Role.Button, onClickLabel = "Change", onClick = onClick).background(look.level3).border(1.dp, look.outline, RoundedCornerShape(10.dp)).heightIn(min = 52.dp).padding(12.dp, 7.dp), Arrangement.Center) {
    Text(label, color = look.muted, style = MaterialTheme.typography.bodySmall)
    Text(value, style = MaterialTheme.typography.bodyLarge)
}
/** Chooses a day and a time in the future. */
@Composable
fun WhenDialog(title: String, submit: String, onClose: () -> Unit, onPick: (Long) -> Unit) {
    val zone = rememberShows().zone
    var day by rememberSaveable { mutableStateOf(dayAt(System.currentTimeMillis(), zone).plusDays(1)) }
    var time by rememberSaveable { mutableStateOf(LocalTime.of(8, 0)) }
    val at = atTime(day, time, zone)
    val late = at <= rememberNow()
    AlertDialog(
        onClose, { TextButton(submit, { onPick(at); onClose() }, enabled = !late) }, dismissButton = { TextButton("Cancel", onClose, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { DateField("Day", day, { day = it }); TimeField("Time", time, { time = it }); if (late) Hint("This is in the past.", true) else Hint("In $zone") } },
    )
}
/** Asks for a space, if there is more than one. */
@Composable
fun SpaceField(value: String?, onChange: (String) -> Unit) {
    val all = known().spaces
    if (all.size > 1) ChooseRow("Space", all, value ?: all[0].first, onChange, hint = "It stays there.")
}

/** A button that opens a menu. */
@Composable
fun MenuButton(label: String, icon: ImageVector, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable ColumnScope.(close: () -> Unit) -> Unit) = Box(modifier) {
    var open by remember { mutableStateOf(false) }
    IconButton(label, icon, { open = true }, enabled = enabled)
    DropdownMenu(open, { open = false }, containerColor = look.level3) { content { open = false } }
}
@Composable fun MenuTitle(text: String) = Text(text, Modifier.padding(12.dp, 8.dp), look.muted, style = MaterialTheme.typography.labelMedium)
@Composable
fun UsualTimes(onPick: (Long) -> Unit, onOther: () -> Unit) {
    val zone = rememberShows().zone
    for ((name, at) in remember { usualTimes(zone) }) MenuItem(name) { onPick(at) }
    MenuItem("Another time…") { onOther() }
}

/** Something that is done by pushing a row to the side. [away]: the row goes. */
class Swipe(val label: String, val icon: ImageVector, val away: Boolean, val run: () -> Unit)
@Composable
fun SwipeRow(left: Swipe?, right: Swipe?, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    var moved by remember { mutableFloatStateOf(0f) }
    var width by remember { mutableIntStateOf(1) }
    val shown by androidx.compose.animation.core.animateFloatAsState(moved, androidx.compose.animation.core.spring(stiffness = 900f), label = "swipe")
    var gone by remember { mutableIntStateOf(0) }
    // If it is still there after a while, such as in another list, it comes back.
    LaunchedEffect(gone) { if (gone > 0) { delay(700); moved = 0f } }
    val which = if (shown < 0) left else right
    Box(modifier.fillMaxWidth().background(if (which == null) look.paper else look.level5)) {
        if (which != null && shown != 0f) Row(Modifier.matchParentSize().padding(horizontal = 20.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            val rtl = androidx.compose.ui.platform.LocalLayoutDirection.current == androidx.compose.ui.unit.LayoutDirection.Rtl
            // On the side that becomes free, whatever the language.
            if ((shown < 0) != rtl) Spacer(Modifier.weight(1f))
            Icon(which.icon, null, Modifier.size(20.dp), tint = look.ink)
            Text(which.label, style = MaterialTheme.typography.labelLarge)
        }
        val state = rememberDraggableState { d -> moved = (moved + d).coerceIn(if (left == null) 0f else -width.toFloat(), if (right == null) 0f else width.toFloat()) }
        Box(
            Modifier.absoluteOffset { androidx.compose.ui.unit.IntOffset(shown.toInt(), 0) }.fillMaxWidth().background(look.paper)
                .draggable(state, Orientation.Horizontal, enabled = left != null || right != null, onDragStopped = { speed ->
                    val s = (if (moved < 0) left else right)?.takeIf { kotlin.math.abs(moved) > width * .35f || kotlin.math.abs(speed) > 2500 && kotlin.math.abs(moved) > width * .1f && (speed < 0) == (moved < 0) }
                    if (s == null) moved = 0f else { moved = if (s.away) (if (moved < 0) -width.toFloat() else width.toFloat()) else 0f; if (s.away) gone++; s.run() }
                }),
        ) { Box(Modifier.fillMaxWidth().onSizeChanged { width = maxOf(1, it.width) }) { content() } }
    }
}
