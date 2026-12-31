@file:UseSerializers(DayText::class, TimeText::class)
package io.twodb.engage

import io.twodb.kit.Ids
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.UseSerializers
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

object DayText : KSerializer<LocalDate> {
    override val descriptor = PrimitiveSerialDescriptor("day", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: LocalDate) = encoder.encodeString(value.toString())
    override fun deserialize(decoder: Decoder): LocalDate = LocalDate.parse(decoder.decodeString())
}
object TimeText : KSerializer<LocalTime> {
    override val descriptor = PrimitiveSerialDescriptor("time", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: LocalTime) = encoder.encodeString(value.toString())
    override fun deserialize(decoder: Decoder): LocalTime = LocalTime.parse(decoder.decodeString())
}
/** `NEVER` ends. */
private const val NEVER = 253_370_764_800_000

/** What the form for an event shows, as days and times in one time zone. */
@Serializable
data class EventForm(
    /** The one that is changed, with the time of the occurrence that was opened. */
    val old: Occurrence? = null, val calendar: String = "", val title: String = "", val allDay: Boolean = false, val zone: String, val from: LocalDate, val to: LocalDate, val start: LocalTime, val end: LocalTime, val location: String = "", val link: String = "",
    val notes: String = "", val guests: List<Person> = emptyList(), val tell: Boolean = true, /** Null: as in the calendar. */ val reminders: List<Int>? = null, val busy: Boolean = true, val repeat: Repeat? = null, /** A rule that the form cannot show. */ val special: String? = null, val part: Part = Part.All,
) {
    private val z get() = ZoneId.of(zone)
    val starts get() = if (allDay) dayUtc(from) else atTime(from, start, z)
    val ends get() = if (allDay) dayUtc(to) + DAY else atTime(to, end, z)
    val late get() = ends < if (allDay) starts + DAY else starts
    /** A new all-day event is on its selected day; a timed event may end after midnight. */
    fun wholeDay(on: Boolean) = when {
        on -> copy(allDay = true, to = if (old == null) from else to)
        else -> copy(allDay = false, to = if (old == null && end < start) from.plusDays(1) else to)
    }
    /** The end moves with the start. */
    fun moveFrom(d: LocalDate) = copy(from = d, to = to.plusDays(daysBetween(from, d).toLong()))
    fun moveStart(t: LocalTime): EventForm {
        if (from != to || end < start) return copy(start = t)
        val e = minOf(t.toSecondOfDay() / 60 + (end.toSecondOfDay() - start.toSecondOfDay()) / 60, 1439)
        return copy(start = t, end = LocalTime.of(e / 60, e % 60))
    }
    /** Null if there is nothing wrong. */
    fun wrong(): String? = when {
        calendar.isEmpty() -> "Create a calendar first."
        title.isBlank() -> "It needs a title."
        late -> "It ends before it starts."
        else -> guests.firstOrNull { !isAddress(it.address) }?.let { "“${it.address}” is no address." }
    }
    fun event(o: Overview, me: String, name: String): Event {
        val e = old?.event
        val rule = special ?: repeat?.let { writeRepeat(it, from, allDay, z) }
        var (a, b) = starts to ends
        if (e?.repeats != null && part == Part.All) {
            // Moving all of them moves the first one by as much.
            val first = if (e.all_day) utcDay(e.starts_at) else dayAt(e.starts_at, ZoneId.of(e.time_zone))
            val this1 = if (e.all_day) utcDay(old.starts_at) else dayAt(old.starts_at, ZoneId.of(e.time_zone))
            val day = first.plusDays(daysBetween(this1, from).toLong())
            a = if (allDay) dayUtc(day) else atTime(day, start, z)
            b = a + (ends - starts)
        }
        val id = e?.id ?: Ids.new()
        val account = o.accounts.firstOrNull { x -> x.id == o.calendars.firstOrNull { it.id == calendar }?.account_id } ?: o.accounts.firstOrNull { it.id == o.preference?.default_account } ?: o.accounts.firstOrNull()
        return Event(
            id, calendar, e?.uid ?: "$id@twodb", title.trim(), notes, location.trim(), link.trim().ifEmpty { null }, allDay, a, b, if (allDay) "UTC" else zone, if (part == Part.This && e?.repeats != null) null else rule, e?.skipped.orEmpty(),
            if (rule == null) b else if (e?.repeats == rule) e.over_at else NEVER, e?.series_id, e?.instead_of, e?.state ?: "confirmed", busy, e?.organizer ?: if (guests.isNotEmpty() && account != null) Person(name.ifEmpty { account.name }, account.address) else null,
            guests.map { p -> e?.guests?.firstOrNull { it.person.address == p.address } ?: Guest(p) }, reminders, e?.edited_at ?: 0,
        )
    }
    companion object {
        /** [time] null: the whole day. */
        fun new(o: Overview, me: String, here: ZoneId, day: LocalDate, time: LocalTime?): EventForm {
            val mine = myCalendars(o, me).filter { !it.calendar.read_only }
            val at = time ?: LocalTime.of(9, 0)
            val ends = atTime(day, at, here) + HOUR
            return EventForm(null, (mine.firstOrNull { it.calendar.id == o.preference?.default_calendar } ?: mine.firstOrNull())?.calendar?.id.orEmpty(), "", time == null, here.id, day, if (time == null) day else dayAt(ends, here), at, timeAt(ends, here))
        }
        fun of(x: Occurrence, here: ZoneId): EventForm {
            val e = x.event
            val zone = if (e.all_day) here else io.twodb.kit.zoneOf(e.time_zone)
            val rule = e.repeats?.let { readRepeat(it, zone) }
            return EventForm(
                x, e.calendar_id, e.title, e.all_day, zone.id, if (e.all_day) utcDay(x.starts_at) else dayAt(x.starts_at, zone), if (e.all_day) utcDay(maxOf(x.ends_at - DAY, x.starts_at)) else dayAt(x.ends_at, zone), if (e.all_day) LocalTime.of(9, 0) else timeAt(x.starts_at, zone),
                if (e.all_day) LocalTime.of(10, 0) else timeAt(x.ends_at, zone), e.location, e.link.orEmpty(), e.description, e.guests.map { it.person }, true, e.reminders, e.busy, rule, e.repeats.takeIf { rule == null }, if (e.repeats != null) Part.This else Part.All,
            )
        }
    }
}
