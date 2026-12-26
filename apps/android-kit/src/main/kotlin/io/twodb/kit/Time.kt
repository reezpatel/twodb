package io.twodb.kit

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

fun zoneOf(name: String?): ZoneId = try { if (name.isNullOrEmpty()) ZoneId.systemDefault() else ZoneId.of(name) } catch (_: java.time.DateTimeException) { ZoneId.systemDefault() }

/** Times for people, in the words of the web. [hours24] as the phone is set. */
class Shows(val zone: ZoneId, private val locale: Locale = Locale.getDefault(), hours24: Boolean = true) {
    private fun of(pattern: String) = DateTimeFormatter.ofPattern(pattern, locale)
    private fun like(skeleton: String) = of(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton))
    private val clock = like(if (hours24) "Hmm" else "hmma")
    private val dayMonth = like("dMMM")
    private val date = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale)
    private val long = like("EEEEdMMMM")
    private val longYear = like("EEEEdMMMMy")

    fun day(at: Long): LocalDate = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    fun time(at: Long): String = clock.format(Instant.ofEpochMilli(at).atZone(zone))
    fun full(at: Long): String = "${date.format(day(at))}, ${time(at)}"
    /** Short, for lists: the time today, otherwise the day. */
    fun short(at: Long, now: Long = System.currentTimeMillis()): String {
        val (a, b) = day(at) to day(now)
        return if (a == b) time(at) else if (a.year == b.year) dayMonth.format(a) else date.format(a)
    }
    fun day(d: LocalDate, now: Long = System.currentTimeMillis()): String = (if (d.year == day(now).year) long else longYear).format(d)
}
