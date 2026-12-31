package io.twodb.engage

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.core.net.toUri
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.JsonObject
import java.time.LocalDate

/** Which screen, with the addresses of the web app, such as `/mail/inbox/01K8..`. */
sealed interface Route {
    /** [view] is one of [VIEWS]. */
    data class Mail(val view: String = "inbox", val account: String? = null, val label: String? = null, val unread: Boolean = false) : Route
    data class Conversation(val id: String) : Route
    data class Write(val draft: String) : Route
    data class Days(val view: View? = null, val date: LocalDate? = null) : Route
    data object Contacts : Route
    data class Person(val id: String) : Route
    data class SmsList(val view: String = "inbox", val label: String? = null) : Route
    data class SmsTalk(val id: String) : Route
    data class SmsNew(val to: String = "", val text: String = "") : Route
    data class Search(val text: String = "", val kind: String = "mail") : Route
    /** [page] is one of [PAGES], or empty for the list of them. */
    data class Settings(val page: String = "") : Route
    data object AddServer : Route

    val path: String get() = when (this) {
        is Mail -> "/mail/$view" + query("account" to account, "label" to label, "unread" to "1".takeIf { unread })
        is Conversation -> "/mail/all/$id"
        is Write -> "/write/$draft"
        is Days -> "/calendar" + (view?.let { "/${it.name.lowercase()}" } ?: "") + (if (view != null && date != null) "/$date" else "")
        Contacts -> "/contacts"
        is Person -> "/contacts/$id"
        is SmsList -> "/sms" + query("view" to view.takeIf { it != "inbox" }, "label" to label)
        is SmsTalk -> "/sms/$id"
        is SmsNew -> "/sms/new" + query("to" to to.ifEmpty { null }, "text" to text.ifEmpty { null })
        is Search -> "/search" + query("q" to text.ifEmpty { null }, "in" to kind.takeIf { it != "mail" })
        is Settings -> "/settings" + if (page.isEmpty()) "" else "/$page"
        AddServer -> "/server"
    }
    companion object {
        val PAGES = linkedMapOf("workspaces" to "Workspaces", "phone" to "This phone", "accounts" to "Accounts", "labels" to "Labels", "rules" to "Rules", "senders" to "Senders", "notifications" to "Notifications", "general" to "General")
        private fun query(vararg all: Pair<String, String?>) = all.filter { it.second != null }.joinToString("&") { "${it.first}=${Uri.encode(it.second)}" }.let { if (it.isEmpty()) "" else "?$it" }
        /** Null for whatever is no page of Engage. The address may come from anybody. */
        fun of(path: String): Route? {
            val u = ("https://x" + if (path.startsWith("/")) path else return null).toUri()
            fun id(text: String?) = text?.takeIf(Ids::good)
            fun query(name: String) = u.getQueryParameter(name)
            val p = u.pathSegments
            val (area, one, two) = Triple(p.getOrNull(0), p.getOrNull(1), p.getOrNull(2))
            if (p.size > 3) return null
            return when (area) {
                null -> Mail()
                "mail" -> if (two != null) id(two)?.let(::Conversation) else if (one != null && one !in VIEWS) null else Mail(one ?: "inbox", id(query("account")), id(query("label")), query("unread") == "1")
                "write" -> if (two == null) id(one)?.let(::Write) else null
                "calendar" -> if (one == null) Days() else View.entries.firstOrNull { it.name.equals(one, true) }?.let { Days(it, dayOf(two)) }
                "contacts" -> if (one == null) Contacts else if (two == null) id(one)?.let(::Person) else null
                "sms" -> if (two != null) null else if (one == null) SmsList(query("view")?.takeIf { it in SMS_VIEWS } ?: "inbox", id(query("label"))) else if (one == "new") SmsNew(query("to").orEmpty().take(500), query("text").orEmpty().take(MOST_SMS)) else id(one)?.let(::SmsTalk)
                "search" -> if (one != null) null else Search(query("q").orEmpty().take(200), query("in")?.takeIf { it in KINDS } ?: "mail")
                "settings" -> if (one == null) Settings() else if (two == null && one in PAGES) Settings(one) else null
                "server" -> AddServer.takeIf { one == null }
                else -> null
            }
        }
        /** Of a link such as `https://twodb.example.com/engage/mail/..`. */
        fun ofLink(link: Uri): Route? {
            val path = link.encodedPath.orEmpty()
            if (link.scheme != "https" && link.scheme != "http" || path != "/engage" && !path.startsWith("/engage/")) return null
            return of(path.removePrefix("/engage").ifEmpty { "/" } + (link.encodedQuery?.let { "?$it" } ?: ""))
        }
    }
}
val SMS_VIEWS = linkedMapOf("inbox" to "Inbox", "codes" to "Codes", "archive" to "Archive", "spam" to "Spam", "trash" to "Trash")
val KINDS = linkedMapOf("mail" to "Mail", "events" to "Events", "contacts" to "Contacts", "sms" to "SMS")
const val MOST_SMS = 5000
/** Those of the bar at the bottom. */
val Route.main get() = this is Route.Mail || this is Route.Days || this == Route.Contacts || (this is Route.SmsList && view == "inbox" && label == null)

/** The screens one above the other. */
class Nav {
    val stack = MutableStateFlow<List<Route>>(listOf(Route.Mail()))
    val now get() = stack.value.last()
    fun go(r: Route) = stack.update { s ->
        when {
            // The main places have nothing below them but the inbox.
            r == Route.Mail() -> listOf(r)
            r.main -> listOf(Route.Mail(), r)
            r is Route.Settings && r.page.isEmpty() -> s.filterNot { it is Route.Settings } + r
            s.last() == r -> s
            else -> s + r
        }
    }
    /** From outside, such as a notification: back leads to the list it belongs to. */
    fun start(r: Route) {
        val list = when (r) { is Route.SmsTalk, is Route.SmsNew -> Route.SmsList(); is Route.Person -> Route.Contacts; is Route.Settings -> if (r.page.isEmpty()) null else Route.Settings(); else -> null }
        stack.value = listOfNotNull(Route.Mail(), list, r).distinct()
    }
    fun replace(r: Route) = stack.update { it.dropLast(1) + r }
    /** False if there is nothing below. */
    fun back(): Boolean { val s = stack.value; if (s.size > 1) stack.value = s.dropLast(1); return s.size > 1 }
    fun forget(r: Route) = stack.update { s -> s.filterNot { it == r }.ifEmpty { listOf(Route.Mail()) } }
}

/** What came from another app and begins a mail. */
data class Shared(val start: Start, val files: List<Uri> = emptyList())
data class Said(val text: String, val action: Pair<String, () -> Unit>? = null)

/** One workspace while it is shown. It stays when Android makes the activity anew. */
class EngageSession(val app: Context, val kit: Kit, val w: WorkspaceBridge) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val store = Store(w, scope, kit.onScreen)
    val pictures = Pictures(w, scope)
    val files = Files(app)
    val nav = Nav()
    val names = Names(app, w)
    private val writings = MutableStateFlow<Map<String, Writing>>(emptyMap())
    /** What was begun, and could not be saved when it was left. */
    val open: StateFlow<Map<String, Writing>> = writings

    /** What was typed for an SMS conversation and not sent. */
    val begunSms = java.util.concurrent.ConcurrentHashMap<String, String>()

    fun start() {
        scope.launch { store.run() }
        scope.launch { kit.networks.drop(1).collect { store.syncNow() } }
        scope.launch { store.version(Area.Contacts).collect { names.forget() } }
        // Android may end the app soon after it was left.
        scope.launch { kit.onScreen.collect { if (!it) saveAll() } }
    }
    private suspend fun saveAll() { for (x in writings.value.values) try { x.flush() } catch (e: BridgeException) { Log.i(LOG, "draft: $e") } }
    /** For the user, from work without a screen. */
    val said = MutableSharedFlow<Said>(extraBufferCapacity = 8)
    fun say(text: String, action: Pair<String, () -> Unit>? = null) { said.tryEmit(Said(text, action)) }
    /** Does something that goes on if the screen is left, and says so if it did not work. */
    fun act(done: String? = null, work: suspend Store.() -> Unit): Job = scope.launchCatching({ say((it as? NoFile)?.reason ?: it.words) }) { store.work(); done?.let { say(it) } }

    //== Writing
    fun begin(d: Draft, copies: List<DraftFile> = emptyList()): Writing = Writing(this, d, emptyList(), true, copies).also { x -> writings.update { it + (d.id to x) }; x.start(); nav.go(Route.Write(d.id)) }
    fun writing(id: String): Writing? = writings.value[id]
    /** One that is saved. Null if it was sent or deleted. */
    suspend fun openDraft(id: String): Writing? {
        writing(id)?.let { return it }
        val d = store.ask<List<DraftDetails>>("engage.draft.list").firstOrNull { it.draft.id == id } ?: return null
        return synchronized(this) { writing(id) ?: Writing(this, d.draft, d.files, false).also { x -> writings.update { it + (id to x) } } }
    }
    fun forget(x: Writing) { if (writing(x.id) === x) writings.update { it - x.id } }
    /** A new mail, or null if there is no account to send with. */
    fun write(s: Start = Start(), files: List<Uri> = emptyList()): Writing? {
        val d = blankDraft(store.known.value.start, store.me, s)
        if (d == null) { say("Add an account in the settings first."); return null }
        return begin(d).also { x -> if (s != Start()) x.touch(); if (files.isNotEmpty()) scope.launch { x.attach(files) } }
    }
    fun answer(kind: String, m: Message, d: ThreadDetails, full: (Long) -> String) {
        act {
            // The texts of older mails are not always there yet.
            val body = d.bodies.firstOrNull { it.id == m.id } ?: ask<ThreadDetails>("engage.thread.get", "id" to js(m.thread_id), "older_texts" to js(true)).bodies.firstOrNull { it.id == m.id }
            val new = answerDraft(kind, m, body, d.attachments, known.value.start, me, full)
            if (new == null) say("Add an account in the settings first.") else begin(new.draft, new.copies)
        }
    }

    //== Conversations
    /** Changes conversations. With a message, it can be undone. */
    fun change(threads: List<ThreadInfo>, p: Patch, message: String? = null) {
        if (threads.isEmpty()) return
        suspend fun send(all: List<Pair<ThreadInfo, Patch>>) { for (r in requests(all)) w.call("engage.thread.change", r) }
        val first = scope.async { send(threads.map { it to p }) }
        scope.launchCatching({ say(it.words) }) {
            first.await()
            // Never before the change itself has arrived; otherwise that would win.
            if (message != null) say(message, "Undo" to { act { send(threads.map { it to it.back(p) }) } })
        }
    }
    private fun move(all: List<ThreadInfo>, place: String, word: String) = change(all, Patch(place = place, snooze = 0L.takeIf { all.any { it.snoozed() } }), "${many(all.size)} $word")
    fun archive(all: List<ThreadInfo>) = move(all, "archive", "archived")
    fun trash(all: List<ThreadInfo>) = move(all, "trash", "moved to the trash")
    fun spam(all: List<ThreadInfo>) = move(all, "spam", "marked as spam")
    fun inbox(all: List<ThreadInfo>) = move(all, "inbox", "moved to the inbox")
    fun star(all: List<ThreadInfo>) = change(all, Patch(starred = !all.all { it.thread.starred }))
    fun read(all: List<ThreadInfo>, read: Boolean) = change(all, Patch(read = read), if (all.size > 1) "${many(all.size)} marked as ${if (read) "read" else "unread"}" else null)
    fun mute(all: List<ThreadInfo>, muted: Boolean) = change(all, Patch(muted = muted), "${many(all.size)} ${if (muted) "muted" else "no longer muted"}")
    fun snooze(all: List<ThreadInfo>, at: Long?, shown: String = "") = change(all, Patch(snooze = at ?: 0), if (at == null) "${many(all.size)} back in the inbox" else "${many(all.size)} snoozed until $shown")

    fun changeSms(id: String, place: String? = null, read: Boolean? = null, muted: Boolean? = null, add: List<String> = emptyList(), remove: List<String> = emptyList(), done: String? = null) = act(done) { tell("engage.sms.change", "ids" to js(listOf(id)), "place" to js(place), "read" to js(read), "starred" to js(null as Boolean?), "muted" to js(muted), "add_labels" to js(add), "remove_labels" to js(remove)) }

    fun end() { scope.launch { saveAll(); scope.cancel() }; pictures.forget() }
}
