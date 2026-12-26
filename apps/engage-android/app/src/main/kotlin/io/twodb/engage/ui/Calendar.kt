package io.twodb.engage.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.kit.*
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle

/** What is open above the calendar. */
private sealed interface Over { data class See(val o: Occurrence) : Over; data class Edit(val form: EventForm) : Over; data class Delete(val o: Occurrence) : Over; data object Day : Over }

/** `/calendar/<view>/<day>` */
@Composable
fun CalendarScreen(r: Route.Days) {
    val c = engage
    val start = known().start
    val show = rememberShows()
    val now = rememberNow()
    val locale = LocalConfiguration.current.locales[0]
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    val today = dayAt(now, show.zone)
    val (view, date) = (r.view ?: if (wide) View.Week else View.Day) to (r.date ?: today)
    val (first, count) = rangeOf(view, date, firstWeekday(start.preference?.week_starts))
    fun to(v: View, d: LocalDate) = c.nav.replace(Route.Days(v, d))
    // A day more on both sides, as days begin at another time elsewhere.
    val events = rememberLive(listOf(Area.Calendar), first, count) { ask<List<Occurrence>>("engage.event.list", "from" to js(dayUtc(first) - DAY), "until" to js(dayUtc(first) + (count + 1) * DAY), "calendars" to js(emptyList<String>())) }
    val calendars = remember(start) { myCalendars(start, c.store.me).associateBy { it.calendar.id } }
    val shown = remember(events.data, calendars) { events.data.orEmpty().filter { calendars[it.event.calendar_id]?.shown == true } }
    var over by remember { mutableStateOf<Over?>(null) }
    fun day(d: LocalDate, pattern: String) = DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, pattern), locale).format(d)
    val title = when (view) { View.Day -> day(date, "EEEdMMM"); View.Week -> "${day(first, "dMMM")} – ${day(first.plusDays(6), "dMMM")}"; View.Month -> day(date, "MMMMy"); View.List -> "From ${day(date, "dMMM")}" }
    fun new(d: LocalDate, t: LocalTime?) { over = Over.Edit(EventForm.new(start, c.store.me, show.zone, d, t)) }
    Column(Modifier.fillMaxSize()) {
        Head(title, face = { IconButton("Menu", Icons.Menu, LocalMenu.current) }, onTitle = { over = Over.Day }, titleLabel = "Choose a day") {
            IconButton("Earlier", if (rtl()) Icons.ChevronRight else Icons.ChevronLeft, { to(view, stepOf(view, date, -1)) })
            IconButton("Later", if (rtl()) Icons.ChevronLeft else Icons.ChevronRight, { to(view, stepOf(view, date, 1)) })
            TextButton("Today", { to(view, today) }, kind = Kind.Ghost)
        }
        Chips("View", View.entries.map { it to it.label }, view, { to(it, date) }, Modifier.padding(horizontal = 12.dp))
        PartWarnings(start.accounts, "calendars")
        Box(Modifier.weight(1f)) {
            Loaded(events) {
                val see = { o: Occurrence -> over = Over.See(o) }
                val time = { o: Occurrence -> if (o.event.all_day) "Whole day" else "${show.time(o.starts_at)} – ${show.time(o.ends_at)}" }
                when (view) {
                    View.Month -> MonthGrid(first, count, date, today, shown, calendars, { to(View.Day, it) }, see)
                    View.List -> Agenda(first, count, today, shown, calendars, time, see)
                    else -> TimeGrid(first, count, now, shown, calendars, time, see, { to(View.Day, it) }) { d, t -> new(d, t) }
                }
            }
            RoundButton("Event", Icons.Plus, Modifier.align(Alignment.BottomEnd)) { new(date, if (date == today) timeAt(now, show.zone).let { LocalTime.of(minOf(it.hour + 1, 23), 0) } else LocalTime.of(9, 0)) }
        }
    }
    when (val o = over) {
        is Over.See -> EventDetails(events.data?.firstOrNull { it.key == o.o.key } ?: o.o, { over = null }, { over = Over.Edit(EventForm.of(it, show.zone)) }, { over = Over.Delete(it) })
        is Over.Edit -> EditEvent(o.form) { over = null }
        is Over.Delete -> DeleteEvent(o.o) { over = null }
        Over.Day -> DayDialog(date, { over = null }) { to(view, it) }
        null -> {}
    }
}
@Composable @ReadOnlyComposable private fun rtl() = androidx.compose.ui.platform.LocalLayoutDirection.current == androidx.compose.ui.unit.LayoutDirection.Rtl

/** An event as a small box in its color. Not certain: with a dashed line. Declined or cancelled: struck through. */
@Composable
private fun EventBox(o: Occurrence, color: Color, time: String, modifier: Modifier, small: Boolean = false, onOpen: (Occurrence) -> Unit) {
    val how = lookOf(o.event, known().start.mine)
    val title = o.event.title.ifBlank { "Without a title" }
    val words = when (how) { EventLook.Normal -> ""; EventLook.Tentative -> ", not certain"; EventLook.Declined -> ", declined or cancelled" }
    val shape = RoundedCornerShape(5.dp)
    Column(
        modifier.clip(shape).background(look.paper).background(color.copy(alpha = if (how == EventLook.Normal) .28f else .1f))
            .drawBehind { if (how == EventLook.Tentative) drawRoundRect(color, style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))), cornerRadius = CornerRadius(5.dp.toPx())) else drawRect(color, Offset(if (layoutDirection == androidx.compose.ui.unit.LayoutDirection.Rtl) size.width - 3.dp.toPx() else 0f, 0f), size.copy(width = 3.dp.toPx())) }
            .clickable(role = Role.Button) { onOpen(o) }.clearAndSetSemantics { contentDescription = listOf(title, time, o.event.location).filter { it.isNotBlank() }.joinToString(", ") + words; role = Role.Button; onClick { onOpen(o); true } }
            .padding(start = 6.dp, end = 3.dp, top = if (small) 0.dp else 2.dp),
    ) {
        Text(title, style = if (small) MaterialTheme.typography.labelSmall else MaterialTheme.typography.labelMedium, maxLines = if (small) 1 else 2, overflow = TextOverflow.Ellipsis, textDecoration = if (how == EventLook.Declined) TextDecoration.LineThrough else null)
        if (!small && time.isNotEmpty()) Text(listOf(time, o.event.location).filter { it.isNotBlank() }.joinToString(" · "), color = look.muted, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
@Composable
private fun DayName(d: LocalDate, today: Boolean, modifier: Modifier, onDay: (LocalDate) -> Unit) {
    val show = rememberShows()
    Column(modifier.clickable(onClickLabel = "Show the day") { onDay(d) }.semantics(true) { contentDescription = show.day(d) }.heightIn(min = 48.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Text(d.dayOfWeek.getDisplayName(TextStyle.SHORT, LocalConfiguration.current.locales[0]), Modifier.clearAndSetSemantics {}, look.muted, style = MaterialTheme.typography.labelSmall, maxLines = 1)
        Text("${d.dayOfMonth}", Modifier.clearAndSetSemantics {}.then(if (today) Modifier.background(look.ink, CircleShape) else Modifier).padding(horizontal = 7.dp, vertical = 2.dp), if (today) look.paper else look.ink, style = MaterialTheme.typography.titleSmall)
    }
}

/** One day or a week, hour by hour. */
@Composable
private fun TimeGrid(first: LocalDate, count: Int, now: Long, all: List<Occurrence>, calendars: Map<String, Mine>, time: (Occurrence) -> String, onOpen: (Occurrence) -> Unit, onDay: (LocalDate) -> Unit, onNew: (LocalDate, LocalTime) -> Unit) {
    val show = rememberShows()
    val zone = show.zone
    val placed = remember(all, first, count, zone) { all.map { it to place(it, zone, first, count) } }
    val today = daysBetween(first, dayAt(now, zone))
    val hour = (56 * LocalDensity.current.fontScale.coerceIn(1f, 1.5f)).dp
    val side = 46.dp
    val scroll = rememberScrollState(with(LocalDensity.current) { (hour * 7).roundToPx() })
    fun color(o: Occurrence) = colorOf(calendars[o.event.calendar_id]?.color)
    Column(Modifier.fillMaxSize()) {
        if (count > 1) Row(Modifier.padding(start = side)) { for (i in 0 until count) DayName(first.plusDays(i.toLong()), i == today, Modifier.weight(1f), onDay) }
        val whole = placed.filter { it.second.whole != null }
        if (whole.isNotEmpty()) {
            val lines = lanes(whole.map { it.second.whole!! })
            BoxWithConstraints(Modifier.fillMaxWidth().heightIn(max = 130.dp).verticalScroll(rememberScrollState()).padding(start = side, bottom = 3.dp)) {
                val w = maxWidth / count
                Spacer(Modifier.height(28.dp * (lines.max() + 1)))
                whole.forEachIndexed { i, (o, p) -> EventBox(o, color(o), "Whole day", Modifier.offset(w * p.whole!!.first, 28.dp * lines[i]).size(w * p.whole.count() - 2.dp, 26.dp), true, onOpen) }
            }
        }
        HorizontalDivider(color = look.outline)
        Row(Modifier.fillMaxSize().verticalScroll(scroll).padding(bottom = 88.dp)) {
            Column(Modifier.width(side).clearAndSetSemantics {}) { for (h in 0 until 24) Text(if (h == 0) "" else show.time(atTime(first, LocalTime.of(h, 0), zone)), Modifier.height(hour).padding(horizontal = 4.dp), look.muted, style = MaterialTheme.typography.labelSmall, maxLines = 1) }
            for (d in 0 until count) {
                val parts = placed.flatMap { (o, p) -> p.parts.filter { it.day == d }.map { o to it } }
                val cols = remember(parts) { columns(parts.map { it.second.start to it.second.end }) }
                val line = look.outline
                val day = first.plusDays(d.toLong())
                BoxWithConstraints(
                    Modifier.weight(1f).height(hour * 24).drawBehind { for (h in 0..23) drawLine(line, Offset(0f, h * hour.toPx()), Offset(size.width, h * hour.toPx())); if (d > 0) drawLine(line, Offset(0f, 0f), Offset(0f, size.height)) }
                        .pointerInput(day) { detectTapGestures { at -> val m = (at.y / hour.toPx() * 60).toInt().coerceIn(0, 1439) / 30 * 30; onNew(day, LocalTime.of(m / 60, m % 60)) } }
                        .semantics { contentDescription = "${show.day(day)}, ${eventsOf(parts.size)}" },
                ) {
                    parts.forEachIndexed { i, (o, p) ->
                        val w = maxWidth / cols[i].of
                        // Also a short one can be read and pressed.
                        val h = maxOf(hour * ((p.end - p.start) / 60f), 24.dp)
                        EventBox(o, color(o), time(o), Modifier.offset(w * cols[i].at, minOf(hour * (p.start / 60f), hour * 24 - h)).size(w - 2.dp, h - 1.dp), h < 38.dp, onOpen)
                    }
                    if (d == today) { val t = timeAt(now, zone); Box(Modifier.offset(0.dp, hour * (t.toSecondOfDay() / 3600f)).fillMaxWidth().height(2.dp).background(look.danger)) }
                }
            }
        }
    }
}

@Composable
private fun MonthGrid(first: LocalDate, count: Int, month: LocalDate, today: LocalDate, all: List<Occurrence>, calendars: Map<String, Mine>, onDay: (LocalDate) -> Unit, onOpen: (Occurrence) -> Unit) {
    val show = rememberShows()
    val on = remember(all, show) { val out = HashMap<LocalDate, MutableList<Occurrence>>(); for (o in all) { val d = daysOf(o, show.zone); var x = maxOf(d.start, first); val last = minOf(d.endInclusive, first.plusDays(count - 1L)); while (x <= last) { out.getOrPut(x) { mutableListOf() } += o; x = x.plusDays(1) } }; out }
    Column(Modifier.fillMaxSize()) {
        Row { for (i in 0..6) Text(first.plusDays(i.toLong()).dayOfWeek.getDisplayName(TextStyle.SHORT, LocalConfiguration.current.locales[0]), Modifier.weight(1f).padding(4.dp), look.muted, style = MaterialTheme.typography.labelSmall, maxLines = 1, textAlign = androidx.compose.ui.text.style.TextAlign.Center) }
        BoxWithConstraints(Modifier.weight(1f)) {
            val rows = count / 7
            val height = maxOf(maxHeight / rows, 92.dp)
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for (w in 0 until rows) Row(Modifier.height(height)) {
                    for (i in 0..6) {
                        val d = first.plusDays(w * 7L + i)
                        val events = on[d].orEmpty()
                        Column(Modifier.weight(1f).fillMaxHeight().border(.5.dp, look.outline).clickable(onClickLabel = "Show the day") { onDay(d) }.semantics { contentDescription = "${show.day(d)}, ${eventsOf(events.size)}" }.padding(1.dp), Arrangement.spacedBy(1.dp), Alignment.CenterHorizontally) {
                            Text("${d.dayOfMonth}", Modifier.clearAndSetSemantics {}.then(if (d == today) Modifier.background(look.ink, CircleShape) else Modifier).padding(horizontal = 6.dp), if (d == today) look.paper else if (d.month != month.month) look.muted.copy(alpha = .7f) else look.ink, style = MaterialTheme.typography.labelMedium)
                            val fit = ((height - 24.dp) / 19.dp).toInt().coerceAtLeast(1)
                            events.take(if (events.size > fit) fit - 1 else fit).forEach { o -> EventBox(o, colorOf(calendars[o.event.calendar_id]?.color), if (o.event.all_day) "" else show.time(o.starts_at), Modifier.fillMaxWidth().height(18.dp), true, onOpen) }
                            if (events.size > fit) Text("+${events.size - fit + 1}", Modifier.clearAndSetSemantics {}, look.muted, style = MaterialTheme.typography.labelSmall, maxLines = 1)
                        }
                    }
                }
                Spacer(Modifier.height(72.dp))
            }
        }
    }
}
@Composable
private fun Agenda(first: LocalDate, count: Int, today: LocalDate, all: List<Occurrence>, calendars: Map<String, Mine>, time: (Occurrence) -> String, onOpen: (Occurrence) -> Unit) {
    val show = rememberShows()
    val days = remember(all, first, show) { (0 until count).map { first.plusDays(it.toLong()) }.map { d -> d to all.filter { d in daysOf(it, show.zone) } }.filter { it.second.isNotEmpty() } }
    if (days.isEmpty()) { Empty("Nothing in these 60 days", Modifier.padding(top = 48.dp), Icons.CalendarDays); return }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp, 8.dp, 12.dp, 96.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        for ((d, events) in days) {
            item("$d") { Text(show.day(d) + if (d == today) " · today" else "", Modifier.padding(top = 10.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall) }
            items(events, { "$d ${it.key}" }) { o -> EventBox(o, colorOf(calendars[o.event.calendar_id]?.color), time(o), Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 4.dp), onOpen = onOpen) }
        }
    }
}

/** The calendars in the menu at the side. */
@Composable
fun CalendarMenu() {
    val c = engage
    val start = known().start
    var add by rememberSaveable { mutableStateOf(false) }
    var edit by remember { mutableStateOf<Mine?>(null) }
    MenuTitle("Calendars")
    val all = remember(start) { myCalendars(start, c.store.me) }
    if (all.isEmpty()) Hint("No calendars yet")
    for (m in all) MenuRow(m.calendar.name, null, false, color = if (m.shown) m.color else "#a1a1aa", about = if (m.calendar.problem != null) "Problem" else if (m.shown) null else "Hidden", more = { IconButton("Settings of ${m.calendar.name}", Icons.Settings, { edit = m }) }) {
        c.act { tell("engage.calendar.view", "view" to row((m.view ?: CalendarView(m.calendar.id, me)).copy(shown = !m.shown))) }
    }
    MenuRow("Add a calendar", Icons.Plus, false) { add = true }
    if (add) NewCalendar { add = false }
    edit?.let { EditCalendar(it) { edit = null } }
}
private fun eventsOf(n: Int) = if (n == 1) "1 event" else "$n events"
