package io.twodb.engage

import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import kotlin.math.ceil

const val MINUTE = 60_000L
const val HOUR = 60 * MINUTE
const val DAY = 24 * HOUR

fun dayAt(at: Long, zone: ZoneId): LocalDate = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
fun timeAt(at: Long, zone: ZoneId): LocalTime = Instant.ofEpochMilli(at).atZone(zone).toLocalTime()
/** A time that is skipped when the clocks change becomes the one an hour later. */
fun atTime(day: LocalDate, time: LocalTime, zone: ZoneId): Long = day.atTime(time).atZone(zone).toInstant().toEpochMilli()
/** Midnight UTC, as whole days are saved. */
fun dayUtc(day: LocalDate): Long = day.toEpochDay() * DAY
fun utcDay(at: Long): LocalDate = LocalDate.ofEpochDay(Math.floorDiv(at, DAY))
fun daysBetween(a: LocalDate, b: LocalDate): Int = ChronoUnit.DAYS.between(a, b).toInt()
fun dayOf(text: String?): LocalDate? = try { text?.let(LocalDate::parse) } catch (_: DateTimeParseException) { null }
fun startOfWeek(day: LocalDate, first: DayOfWeek): LocalDate = day.with(TemporalAdjusters.previousOrSame(first))
/** The first of the week by its name in the settings. */
fun firstWeekday(name: String?): DayOfWeek = DayOfWeek.entries.firstOrNull { it.name.equals(name, ignoreCase = true) } ?: DayOfWeek.MONDAY
private val HM = DateTimeFormatter.ofPattern("HH:mm")
fun plainTime(t: LocalTime): String = HM.format(t)

/** Times people often choose, e.g. to be reminded of a mail. */
fun usualTimes(zone: ZoneId, now: Long = System.currentTimeMillis()): List<Pair<String, Long>> {
    val today = dayAt(now, zone)
    val evening = atTime(today, LocalTime.of(18, 0), zone)
    val eight = LocalTime.of(8, 0)
    return listOfNotNull(
        ("This evening" to evening).takeIf { evening - now > HOUR },
        "Tomorrow morning" to atTime(today.plusDays(1), eight, zone),
        "Next Monday" to atTime(today.with(TemporalAdjusters.next(DayOfWeek.MONDAY)), eight, zone),
    ).map { (name, at) -> "$name, ${plainTime(timeAt(at, zone))}" to at }
}

//== The calendar
enum class View(val label: String) { Day("Day"), Week("Week"), Month("Month"), List("List") }
/** The first day that is shown, and how many. */
fun rangeOf(view: View, date: LocalDate, first: DayOfWeek): Pair<LocalDate, Int> = when (view) {
    View.Day -> date to 1
    View.Week -> startOfWeek(date, first) to 7
    View.List -> date to 60
    View.Month -> startOfWeek(date.withDayOfMonth(1), first).let { it to ceil(daysBetween(it, date.withDayOfMonth(1).plusMonths(1)) / 7.0).toInt() * 7 }
}
fun stepOf(view: View, date: LocalDate, n: Long): LocalDate = when (view) { View.Day -> date.plusDays(n); View.Week -> date.plusWeeks(n); View.Month -> date.plusMonths(n); View.List -> date.plusDays(30 * n) }

data class Mine(val calendar: Calendar, val view: CalendarView?) { val color get() = view?.color ?: calendar.color; val shown get() = view?.shown ?: true }
fun myCalendars(o: Overview, me: String): List<Mine> = o.calendars.map { c -> Mine(c, o.calendar_views.firstOrNull { it.calendar_id == c.id && it.user_id == me }) }
    .sortedWith(compareBy<Mine> { it.calendar.account_id != null }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.calendar.name })

enum class EventLook { Normal, Tentative, Declined }
fun lookOf(e: Event, mine: Set<String>): EventLook {
    val answer = e.guests.firstOrNull { it.person.address.lowercase() in mine }?.answer
    return if (e.state == "cancelled" || answer == "No") EventLook.Declined else if (e.state == "tentative" || answer == "Waiting" || answer == "Maybe") EventLook.Tentative else EventLook.Normal
}
/** The first and the last day something is on. Whole days are the same in all time zones. */
fun daysOf(o: Occurrence, zone: ZoneId): ClosedRange<LocalDate> {
    val end = maxOf(o.ends_at - 1, o.starts_at)
    return if (o.event.all_day) utcDay(o.starts_at)..utcDay(end) else dayAt(o.starts_at, zone)..dayAt(end, zone)
}
data class DayPart(val day: Int, val start: Int, val end: Int)
/** The parts of an occurrence on each day of a view, in minutes, or the whole days it covers. */
data class Placed(val whole: IntRange? = null, val parts: List<DayPart> = emptyList())
fun place(o: Occurrence, zone: ZoneId, first: LocalDate, count: Int): Placed {
    val on = daysOf(o, zone)
    val (a, b) = daysBetween(first, on.start) to daysBetween(first, on.endInclusive)
    if (b < 0 || a >= count) return Placed()
    val days = maxOf(0, a)..minOf(count - 1, b)
    if (o.event.all_day || o.ends_at - o.starts_at >= DAY) return Placed(days)
    fun minutes(at: Long) = timeAt(at, zone).let { it.hour * 60 + it.minute }
    return Placed(parts = days.map { d ->
        val start = if (d == a) minutes(o.starts_at) else 0
        val end = if (d == b) minutes(o.ends_at).let { m -> if (m > 0) m else if (b > a || o.ends_at > o.starts_at) 1440 else start } else 1440
        DayPart(d, start, maxOf(end, start))
    })
}
data class Column(val at: Int, val of: Int)
/** Which column an event gets, of how many, so that those at the same time are side by side. */
fun columns(events: List<Pair<Int, Int>>): List<Column> {
    val out = MutableList(events.size) { Column(0, 1) }
    var group = mutableListOf<Int>()
    var ends = mutableListOf<Int>()
    var until = Int.MIN_VALUE
    fun close() { for (i in group) out[i] = out[i].copy(of = ends.size); group = mutableListOf(); ends = mutableListOf() }
    for (i in events.indices.sortedWith(compareBy<Int> { events[it].first }.thenByDescending { events[it].second })) {
        val (start, end) = events[i]
        if (start >= until) close()
        val e = maxOf(end, start + 1)
        var c = ends.indexOfFirst { it <= start }
        if (c < 0) { ends += e; c = ends.lastIndex } else ends[c] = e
        out[i] = Column(c, 1)
        until = if (group.isEmpty()) e else maxOf(until, e)
        group += i
    }
    close()
    return out
}
/** Puts bars over several days into as few lines as possible. Gives the line of each. */
fun lanes(bars: List<IntRange>): List<Int> {
    val ends = mutableListOf<Int>()
    val out = MutableList(bars.size) { 0 }
    for (i in bars.indices.sortedWith(compareBy<Int> { bars[it].first }.thenByDescending { bars[it].last })) {
        var l = ends.indexOfFirst { it < bars[i].first }
        if (l < 0) { ends += 0; l = ends.lastIndex }
        ends[l] = bars[i].last
        out[i] = l
    }
    return out
}

//== Repeating
enum class Every(val label: String, val word: String) { DAILY("Every day", "day"), WEEKLY("Every week", "week"), MONTHLY("Every month", "month"), YEARLY("Every year", "year") }
@Serializable
sealed interface Ends {
    @Serializable data object Never : Ends
    @Serializable data class Times(val count: Int) : Ends
    @Serializable data class Until(@Serializable(DayText::class) val day: LocalDate) : Ends
}
/** The repeating the form can show, from and to an RRULE. */
@Serializable data class Repeat(val every: Every, val interval: Int = 1, val days: Set<DayOfWeek> = emptySet(), val ends: Ends = Ends.Never)
private fun DayOfWeek.short() = name.take(2)

/** Null for a rule the form cannot show, such as the last Friday of a month. It is then kept as it is. */
fun readRepeat(rule: String, zone: ZoneId): Repeat? {
    var every: Every? = null
    var out = Repeat(Every.DAILY)
    for (part in rule.replace(Regex("^RRULE:", RegexOption.IGNORE_CASE), "").uppercase().split(';').filter { it.isNotEmpty() }) {
        val (name, value) = part.substringBefore('=') to part.substringAfter('=', "")
        when {
            name == "FREQ" -> every = Every.entries.firstOrNull { it.name == value } ?: return null
            name == "INTERVAL" && Regex("[1-9]\\d{0,2}").matches(value) -> out = out.copy(interval = value.toInt())
            name == "COUNT" && Regex("[1-9]\\d{0,3}").matches(value) -> out = out.copy(ends = Ends.Times(value.toInt()))
            name == "UNTIL" && Regex("\\d{8}(T\\d{6}Z?)?").matches(value) -> {
                val day = dayOf("${value.take(4)}-${value.substring(4, 6)}-${value.substring(6, 8)}") ?: return null
                val time = if (value.endsWith("Z")) try { LocalTime.of(value.substring(9, 11).toInt(), value.substring(11, 13).toInt(), value.substring(13, 15).toInt()) } catch (_: java.time.DateTimeException) { return null } else null
                out = out.copy(ends = Ends.Until(if (time == null) day else day.atTime(time).atZone(ZoneOffset.UTC).withZoneSameInstant(zone).toLocalDate()))
            }
            name == "BYDAY" -> out = out.copy(days = value.split(',').map { v -> DayOfWeek.entries.firstOrNull { it.short() == v } ?: return null }.toSet())
            name == "WKST" -> {}
            else -> return null
        }
    }
    val e = every ?: return null
    return if (out.days.isEmpty() || e == Every.WEEKLY) out.copy(every = e) else null
}
/** [start] is the first day; the last one counts until its end in the time zone of the event. */
fun writeRepeat(r: Repeat, start: LocalDate, allDay: Boolean, zone: ZoneId): String = listOfNotNull(
    "FREQ=${r.every.name}", "INTERVAL=${r.interval}".takeIf { r.interval > 1 },
    "BYDAY=${r.days.ifEmpty { setOf(start.dayOfWeek) }.sorted().joinToString(",") { it.short() }}".takeIf { r.every == Every.WEEKLY },
    when (val e = r.ends) {
        Ends.Never -> null
        is Ends.Times -> "COUNT=${e.count}"
        is Ends.Until -> "UNTIL=" + if (allDay) DateTimeFormatter.BASIC_ISO_DATE.format(e.day) else DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC).format(Instant.ofEpochMilli(atTime(e.day, LocalTime.of(23, 59), zone)))
    },
).joinToString(";")
fun describeRepeat(rule: String, zone: ZoneId, locale: Locale = Locale.getDefault()): String {
    val r = readRepeat(rule, zone) ?: return "Repeats in a special way"
    return (if (r.interval == 1) "Every ${r.every.word}" else "Every ${r.interval} ${r.every.word}s") +
        (if (r.days.isEmpty()) "" else " on " + r.days.sorted().joinToString(", ") { it.getDisplayName(TextStyle.SHORT, locale) }) +
        when (val e = r.ends) { Ends.Never -> ""; is Ends.Times -> ", ${e.count} times"; is Ends.Until -> ", until ${e.day}" }
}
/** When an event is, in words. */
fun whenOf(o: Occurrence, s: io.twodb.kit.Shows): String {
    val on = daysOf(o, s.zone)
    val (first, last) = on.start to on.endInclusive
    return when {
        o.event.all_day -> if (first == last) s.day(first) else "${s.day(first)} to ${s.day(last)}"
        first == last -> "${s.day(first)}, ${s.time(o.starts_at)} to ${s.time(o.ends_at)}"
        else -> "${s.full(o.starts_at)} to ${s.full(o.ends_at)}"
    }
}
