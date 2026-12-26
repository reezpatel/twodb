package io.twodb.engage.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import io.twodb.engage.*
import io.twodb.kit.*
import kotlinx.coroutines.delay

private val HELP = listOf("from:asha" to "From somebody", "to:asha" to "To somebody", "subject:plan" to "In the subject", "label:invoices" to "With a label", "has:file" to "With files", "before:2026-01-31" to "Before a day", "after:2026-01-01" to "After a day", "in:trash" to "Also in the trash")

/** `/search` */
@Composable
fun SearchScreen(r: Route.Search) {
    val c = engage
    val show = rememberShows()
    val kinds = KINDS.filter { it.key != "sms" || hasSms() }
    var text by rememberSaveable { mutableStateOf(r.text) }
    var kind by rememberSaveable { mutableStateOf(r.kind) }
    var asked by rememberSaveable { mutableStateOf(r.text.trim()) }
    LaunchedEffect(text) { if (text.trim() != asked) { delay(300); asked = text.trim() } }
    val focus = remember { FocusRequester() }
    var begun by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (!begun && r.text.isEmpty()) focus.requestFocus(); begun = true }
    Column(Modifier.fillMaxSize()) {
        Head("Search", onBack = { c.nav.back() })
        SearchField(text, { text = it.take(200) }, "Search", "Search", Modifier.padding(horizontal = 12.dp, vertical = 6.dp).focusRequester(focus)) { asked = text.trim() }
        Chips("Search in", kinds.toList(), kind, { kind = it }, Modifier.padding(horizontal = 12.dp))
        if (asked.isEmpty()) Column(Modifier.verticalScroll(rememberScrollState()).imePadding().padding(16.dp)) {
            Text("Type words that should all be there. Trash and spam are left out.", color = look.muted)
            Section("More exactly", Modifier.padding(top = 8.dp)) { for ((word, about) in HELP) OpenRow(about, { text = "${text.trim()} ${word.substringBefore(':')}:".trim(); focus.requestFocus() }, text = word) }
        } else Results(asked, kind, show)
    }
}
@Composable
private fun Results(asked: String, kind: String, show: Shows) {
    val c = engage
    @Composable fun <T> list(area: Area, of: (Found) -> List<T>, keyOf: (T) -> Any, row: @Composable (T) -> Unit) {
        val pages = rememberPages(asked, kind, keyOf = keyOf) { after, count -> ask<Found>("engage.search", "text" to js(asked), "kinds" to js(listOf(kind)), "after" to js(after), "count" to js(count)).let { of(it) to it.next } }
        PagesList(pages, area, Modifier.imePadding(), empty = { Empty("Nothing found", icon = Icons.Search) }) { all -> items(all, keyOf) { row(it) } }
    }
    when (kind) {
        "events" -> list(Area.Calendar, Found::events, { it.id }) { e -> OpenRow(e.title.ifBlank { "Without a title" }, { c.nav.go(Route.Days(View.Day, if (e.all_day) utcDay(e.starts_at) else dayAt(e.starts_at, show.zone))) }, text = e.location.ifBlank { e.description }, time = show.short(e.starts_at), media = { Icon(Icons.CalendarDays, null, Modifier.size(20.dp)) }) }
        "contacts" -> list(Area.Contacts, Found::contacts, { it.id }) { x -> OpenRow(x.name, { c.nav.go(Route.Person(x.id)) }, text = listOf(x.job, x.company).filter { it.isNotBlank() }.joinToString(", "), media = { ContactFace(x, 40.dp) }) }
        "sms" -> list(Area.Sms, Found::sms, { it.id }) { m -> OpenRow(rememberNames(m.number.split(',')), { c.nav.go(Route.SmsTalk(m.thread_id)) }, text = m.body, lines = 2, time = show.short(m.at), media = { Icon(Icons.MessageSquare, null, Modifier.size(20.dp)) }) }
        else -> list(Area.Mail, Found::threads, { it.thread.id }) { t -> ThreadRow(t, { c.nav.go(Route.Conversation(t.thread.id)) }) }
    }
}
