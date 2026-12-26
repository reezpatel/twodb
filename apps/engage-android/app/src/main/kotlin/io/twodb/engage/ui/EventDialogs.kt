package io.twodb.engage.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.kit.*
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle

private val ANSWERS = mapOf("Waiting" to "No answer yet", "Yes" to "Comes", "No" to "Does not come", "Maybe" to "Maybe")
private val BEFORE = listOf(emptyList<Int>() to "None", listOf(0) to "When it starts", listOf(5) to "5 minutes before", listOf(10) to "10 minutes before", listOf(30) to "30 minutes before", listOf(60) to "1 hour before", listOf(1440) to "1 day before")
private val REMINDERS: List<Pair<List<Int>?, String>> = listOf<Pair<List<Int>?, String>>(null to "As in the calendar") + BEFORE + (listOf(10080) to "1 week before")

/** Everything about an event. */
@Composable
fun EventDetails(o: Occurrence, onClose: () -> Unit, onEdit: (Occurrence) -> Unit, onDelete: (Occurrence) -> Unit) {
    val c = engage
    val start = known().start
    val show = rememberShows()
    val e = o.event
    val of = myCalendars(start, c.store.me).firstOrNull { it.calendar.id == e.calendar_id }
    val invited = e.guests.any { it.person.address.lowercase() in start.mine } && e.organizer?.address?.lowercase() !in start.mine
    val links = LocalUriHandler.current
    val fixed = of?.calendar?.read_only ?: true
    AlertDialog(
        onClose, { if (fixed) TextButton("Close", onClose, kind = Kind.Ghost) else TextButton("Edit", { onEdit(o) }) }, dismissButton = if (fixed) null else ({ TextButton("Delete", { onDelete(o) }, kind = Kind.Danger) }), containerColor = look.level3,
        title = { Text(e.title.ifBlank { "Without a title" }, style = MaterialTheme.typography.titleLarge) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                Text(whenOf(o, show))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { ColorDot(of?.color); Text(of?.calendar?.name ?: "Calendar", color = look.muted); if (e.state == "cancelled") Tag("Cancelled", strong = true) else if (e.state == "tentative") Tag("Not certain") }
                if (e.repeats != null) Hint(describeRepeat(e.repeats, zoneOf(e.time_zone), LocalConfiguration.current.locales[0])) else if (e.series_id != null) Hint("Changed for this day only")
                if (!e.all_day && e.time_zone != show.zone.id) Hint("${plainTime(timeAt(o.starts_at, zoneOf(e.time_zone)))} in ${e.time_zone}")
                if (e.location.isNotBlank()) SelectionContainer { Text(e.location) }
                if (e.link != null) if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(e.link)) TextButton("Open the link", { links.openUri(e.link) }, kind = Kind.Secondary, icon = Icons.Link) else Text(e.link)
                if (e.description.isNotBlank()) SelectionContainer { LinkedText(plainNotes(e.description)) }
                for (g in e.guests) Column { Text(nameOf(g.person)); Hint((ANSWERS[g.answer] ?: "") + (if (g.optional) ", optional" else "") + if (g.person.address == e.organizer?.address) ", invites" else "") }
                if (e.organizer != null && e.guests.none { it.person.address == e.organizer.address }) Hint("Invited by ${wholeName(e.organizer)}")
                if (invited) AnswerButtons(e)
                if (fixed) Hint("This calendar can only be read.")
            }
        },
    )
}
/** Google writes HTML into its notes. */
private fun plainNotes(t: String) = if (Regex("<(br|p|a|b|ul|div|span)[\\s>/]", RegexOption.IGNORE_CASE).containsMatchIn(t)) org.jsoup.Jsoup.parse(t.replace(Regex("<br\\s*/?>|</p>|</li>|</div>", RegexOption.IGNORE_CASE), "\n")).body().wholeText().trim() else t

@Composable
private fun PartField(value: Part, onChange: (Part) -> Unit) = ChooseRow("This event repeats. Change", Part.entries.map { it to it.label }, value, onChange)

@Composable
fun DeleteEvent(o: Occurrence, onClose: () -> Unit) {
    val c = engage
    val e = o.event
    var part by rememberSaveable { mutableStateOf(if (e.repeats != null) Part.This else Part.All) }
    var tell by rememberSaveable { mutableStateOf(true) }
    val work = rememberWork()
    AlertDialog(
        onClose, { TextButton("Delete", { work.go { c.store.tell("engage.event.delete", "id" to js(e.id), "which" to which(part, o.starts_at), "tell_guests" to js(e.guests.isNotEmpty() && tell)); c.say("The event was deleted."); onClose() } }, kind = Kind.Danger, busy = work.busy) },
        dismissButton = { TextButton("Cancel", onClose, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text("Delete “${e.title}”?", style = MaterialTheme.typography.titleLarge) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (e.repeats != null) PartField(part) { part = it } else Text("This cannot be undone.")
                if (e.guests.isNotEmpty()) SwitchRow("Tell the guests by mail", tell, { tell = it })
                work.error?.let { Hint(it, true) }
            }
        },
    )
}

private val ZONES by lazy { ZoneId.getAvailableZoneIds().filter { '/' in it && !it.startsWith("Etc/") && !it.startsWith("SystemV/") } + "UTC" }
fun zoneList(now: String) = (ZONES + now).distinct().sorted().map { it to it }

/** Creates an event, or changes one. */
@Composable
fun EditEvent(begin: EventForm, onClose: () -> Unit) {
    val c = engage
    val start = known().start
    var f by rememberKept { begin }
    var typed by rememberSaveable { mutableStateOf("") }
    val old = f.old?.event
    val mine = myCalendars(start, c.store.me).filter { !it.calendar.read_only }
    // Guests that were typed but not finished count too.
    val whole = if (typed.isBlank()) f else f.copy(guests = withoutDoubles(f.guests + readPeople(typed)))
    val wrong = whole.wrong()
    FormDialog(if (old != null) "Edit event" else "New event", if (old != null) "Save" else "Create", onClose, wrong == null, wrong.takeIf { f.title.isNotBlank() }, run = {
        val name = c.store.ask<List<Member>>("kernel.members").firstOrNull { it.user == c.store.me }?.name.orEmpty()
        c.store.tell("engage.event.save", "event" to row(whole.event(start, c.store.me, name)), "which" to if (old?.repeats != null) which(f.part, f.old!!.starts_at) else which(Part.All, 0), "tell_guests" to js(whole.guests.isNotEmpty() && f.tell))
        c.say(if (old != null) "The event was changed." else "The event was created.")
    }) {
        if (old?.repeats != null) PartField(f.part) { f = f.copy(part = it) }
        Field(f.title, { f = f.copy(title = it.take(500)) }, "Title", showLabel = true)
        SwitchRow("Whole day", f.allDay, { f = f.copy(allDay = it) })
        DateField("From", f.from, { f = f.moveFrom(it) })
        if (!f.allDay) TimeField("Starts at", f.start, { f = f.moveStart(it) })
        DateField("Until", f.to, { f = f.copy(to = it) })
        if (!f.allDay) TimeField("Ends at", f.end, { f = f.copy(end = it) })
        if (!f.allDay) ChooseRow("Time zone", zoneList(f.zone), f.zone, { f = f.copy(zone = it) })
        if (f.part != Part.This || old?.repeats == null) RepeatFields(f) { f = it }
        ChooseRow("Calendar", mine.map { it.calendar.id to it.calendar.name }, f.calendar, { if (f.part != Part.This || old?.repeats == null) f = f.copy(calendar = it) })
        Column { Text("Guests"); PeopleField("Guests", f.guests, { f = f.copy(guests = it) }, typed, { typed = it }) }
        if (whole.guests.isNotEmpty()) SwitchRow("Tell the guests by mail", f.tell, { f = f.copy(tell = it) }, hint = "This needs a connection.")
        Field(f.location, { f = f.copy(location = it) }, "Place", showLabel = true)
        Field(f.link, { f = f.copy(link = it) }, "Link", showLabel = true, keyboard = KeyboardType.Uri)
        Field(f.notes, { f = f.copy(notes = it) }, "Notes", showLabel = true, lines = 8)
        ChooseRow("Reminder", (if (REMINDERS.any { it.first == f.reminders }) emptyList() else listOf(f.reminders to "As it was")) + REMINDERS, f.reminders, { f = f.copy(reminders = it) })
        SwitchRow("Busy", f.busy, { f = f.copy(busy = it) }, hint = "Others see that you have no time.")
    }
}
@Composable
private fun RepeatFields(f: EventForm, onChange: (EventForm) -> Unit) {
    val r = f.repeat
    val locale = LocalConfiguration.current.locales[0]
    fun set(n: Repeat?) = onChange(f.copy(repeat = n, special = null))
    val old = f.old?.event?.repeats
    val special = old != null && readRepeat(old, ZoneId.of(f.zone)) == null
    ChooseRow("Repeat", listOf<Pair<String, String>>("" to "Never") + Every.entries.map { it.name to it.label } + if (special) listOf("special" to "In the special way it has") else emptyList(), if (f.special != null) "special" else r?.every?.name.orEmpty(), { v ->
        if (v == "special") onChange(f.copy(repeat = null, special = old)) else if (v.isEmpty()) set(null) else Every.valueOf(v).let { e -> set((r ?: Repeat(e)).copy(every = e, days = if (e == Every.WEEKLY) setOf(f.from.dayOfWeek) else emptySet())) }
    })
    if (r == null) return
    ChooseRow("How often", (listOf(1, 2, 3, 4, 6, 12) + r.interval).distinct().map { it to if (it == 1) "Each time" else if (it == 2) "Every second time" else "Every $it times" }, r.interval, { set(r.copy(interval = it)) })
    if (r.every == Every.WEEKLY) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (d in DayOfWeek.entries) FilterChip(d in r.days, { set(r.copy(days = if (d in r.days) r.days - d else r.days + d)) }, { Text(d.getDisplayName(TextStyle.SHORT, locale)) })
    }
    val kind = when (r.ends) { Ends.Never -> "never"; is Ends.Until -> "until"; is Ends.Times -> "count" }
    ChooseRow("Ends", listOf("never" to "Never", "until" to "On a day", "count" to "After some times"), kind, { k -> set(r.copy(ends = when (k) { "until" -> Ends.Until(f.from.plusDays(90)); "count" -> Ends.Times(10); else -> Ends.Never })) })
    when (val e = r.ends) {
        is Ends.Until -> DateField("Last day", e.day, { d: LocalDate -> set(r.copy(ends = Ends.Until(d))) })
        is Ends.Times -> { var t by rememberSaveable { mutableStateOf("${e.count}") }; Field(t, { v -> t = v.filter(Char::isDigit).take(3); set(r.copy(ends = Ends.Times((t.toIntOrNull() ?: 1).coerceIn(1, 999)))) }, "Times", showLabel = true, keyboard = KeyboardType.Number) }
        Ends.Never -> {}
    }
}

/** A new calendar here, or one that is followed by its link. */
@Composable
fun NewCalendar(onClose: () -> Unit) {
    val c = engage
    val zone = rememberShows().zone
    var link by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    var url by rememberSaveable { mutableStateOf("") }
    var color by rememberSaveable { mutableStateOf("#2f8f9d") }
    var space by rememberSaveable { mutableStateOf(c.store.usualSpace()) }
    val ready = if (link) Regex("^(https?|webcal)://\\S+$", RegexOption.IGNORE_CASE).matches(url.trim()) else name.isNotBlank()
    FormDialog("Add a calendar", "Add", onClose, ready, run = {
        if (link) c.store.askIn<Calendar>(space, "engage.calendar.add_link", "url" to js(url.trim()), "name" to js(name.trim().ifEmpty { null }), "color" to js(color))
        else c.store.askIn<Calendar>(space, "engage.calendar.save", "calendar" to row(Calendar(Ids.new(), c.store.me, null, name.trim(), color, zone.id)))
        c.say("The calendar was added.")
    }) {
        Chips("Kind", listOf(false to "New", true to "By link"), link, { link = it })
        if (link) { Field(url, { url = it }, "Link", placeholder = "https://", showLabel = true, keyboard = KeyboardType.Uri); Hint("It usually ends with .ics. The calendar can only be read, and is kept up to date.") }
        Field(name, { name = it.take(100) }, "Name", showLabel = true)
        if (link) Hint("If empty, the one it has.")
        ColorPicker(color) { color = it }
        SpaceField(space) { space = it }
    }
}
/** Name, color and reminders of a calendar, who has it, and deleting it. */
@Composable
fun EditCalendar(m: Mine, onClose: () -> Unit) {
    val c = engage
    val start = known().start
    val show = rememberShows()
    val x = m.calendar
    val own = x.owner_id == c.store.me
    val share = own && x.account_id == null
    val named = own && !x.from_link && x.account_id == null
    var name by rememberSaveable { mutableStateOf(x.name) }
    var color by rememberSaveable { mutableStateOf(m.color) }
    var before by rememberKept { m.view?.reminders.orEmpty() }
    var everybody by rememberSaveable { mutableStateOf(x.for_everybody) }
    val had = remember { start.calendar_views.filter { it.calendar_id == x.id && it.user_id != c.store.me }.map { it.user_id }.toSet() }
    var people by rememberKept { had }
    var remove by rememberSaveable { mutableStateOf(false) }
    val members = rememberLive(listOf(Area.Settings)) { ask<List<Member>>("kernel.members").filter { it.user != me && !it.disabled } }
    if (remove) { AskDialog("Delete “${x.name}”?", if (x.from_link) "It is no longer followed. You can add it again by its link." else "Its events are deleted for everybody who has it. This cannot be undone.", "Delete", { remove = false }) { c.store.tell("engage.calendar.delete", "id" to js(x.id)); c.say("The calendar was deleted."); onClose() }; return }
    FormDialog(x.name, "Save", onClose, name.isNotBlank(), run = {
        if (named && name.trim() != x.name) c.store.tell("engage.calendar.save", "calendar" to row(x.copy(name = name.trim())))
        c.store.tell("engage.calendar.view", "view" to row(CalendarView(x.id, c.store.me, color, m.shown, before)))
        if (share && (everybody != x.for_everybody || people != had)) c.store.tell("engage.calendar.share", "id" to js(x.id), "everybody" to js(everybody), "with" to js(people.toList()))
    }) {
        if (x.problem != null) Hint(x.problem, true)
        if (x.from_link && x.checked_at != null) Hint("Read ${show.full(x.checked_at)}")
        if (named) Field(name, { name = it.take(100) }, "Name", showLabel = true)
        ColorPicker(color) { color = it }
        Hint("Only you see it this way.")
        ChooseRow("Reminder", (if (BEFORE.any { it.first == before }) emptyList() else listOf(before to "As it was")) + BEFORE, before, { before = it }, hint = "For events without their own.")
        if (share) {
            SwitchRow("Everybody in the workspace", everybody, { everybody = it }, hint = "Also those who join later. They can change its events.")
            if (!everybody) { val others = members.data.orEmpty(); if (members.ready && others.isEmpty()) Hint("Nobody else is in this workspace."); for (p in others) CheckRow(p.name, p.user in people, { on -> people = if (on) people + p.user else people - p.user }) }
        }
        if (own && x.account_id == null) TextButton("Delete", { remove = true }, kind = Kind.Danger, icon = Icons.Trash2)
    }
}
