package io.twodb.cord

import android.content.Context
import android.net.Uri
import androidx.core.net.toUri
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update

/** Which screen, with the addresses of the web app, such as `/chat/01K8../thread/01K9..`. */
sealed interface Route {
    data object Chats : Route
    data object Threads : Route
    data object Settings : Route
    data object Starred : Route
    data class Search(val text: String = "", val chat: String? = null, val by: String? = null) : Route
    /** [at] is the message to show. */
    data class Talk(val place: Place, val at: String? = null) : Route
    data class Info(val chat: String) : Route
    data class Who(val id: String) : Route
    data object NewChat : Route
    data class NewGroup(val chat: String? = null) : Route
    data object AddServer : Route

    val path: String get() = when (this) {
        Chats -> "/"
        Threads -> "/threads"
        Settings -> "/settings"
        Starred -> "/starred"
        NewChat -> "/new"
        AddServer -> "/server"
        is NewGroup -> if (chat == null) "/group" else "/chat/$chat/add"
        is Search -> "/search?text=${Uri.encode(text)}" + (chat?.let { "&chat=$it" } ?: "") + (by?.let { "&by=$it" } ?: "")
        is Talk -> "/chat/${place.chat}" + (place.thread?.let { "/thread/$it" } ?: "") + (at?.let { "?at=$it" } ?: "")
        is Info -> "/chat/$chat/info"
        is Who -> "/person/$id"
    }
    companion object {
        /** Null for whatever is no page of Cord. The address may come from anybody. */
        fun of(path: String): Route? {
            val u = ("https://x" + if (path.startsWith("/")) path else return null).toUri()
            fun id(text: String?) = text?.takeIf(Ids::good)
            fun query(name: String) = u.getQueryParameter(name)
            val p = u.pathSegments
            return when {
                p.isEmpty() -> Chats
                p == listOf("threads") -> Threads
                p == listOf("settings") -> Settings
                p == listOf("starred") -> Starred
                p == listOf("new") -> NewChat
                p == listOf("group") -> NewGroup()
                p == listOf("server") -> AddServer
                p == listOf("search") -> Search(query("text").orEmpty().take(200), id(query("chat")), id(query("by")))
                p[0] == "person" && p.size == 2 -> id(p[1])?.let(::Who)
                p[0] == "chat" && p.size >= 2 -> {
                    val chat = id(p[1]) ?: return null
                    when {
                        p.size == 2 -> Talk(Place(chat), id(query("at")))
                        p.size == 3 && p[2] == "info" -> Info(chat)
                        p.size == 3 && p[2] == "add" -> NewGroup(chat)
                        p.size == 4 && p[2] == "thread" -> id(p[3])?.let { Talk(Place(chat, it), id(query("at"))) }
                        else -> null
                    }
                }
                else -> null
            }
        }
        /** Of a link such as `https://twodb.example.com/cord/chat/..`. */
        fun ofLink(link: Uri): Route? {
            val path = link.encodedPath.orEmpty()
            if (link.scheme != "https" && link.scheme != "http" || path != "/cord" && !path.startsWith("/cord/")) return null
            return of(path.removePrefix("/cord").ifEmpty { "/" } + (link.encodedQuery?.let { "?$it" } ?: ""))
        }
        /** Where a message is to be seen: in the chat, or in its thread. */
        fun to(m: Message) = Talk(Place(m.chat_id, m.thread_id.takeIf { !m.also_in_chat }), m.id)
    }
}

/** The screens one above the other. */
class Nav {
    val stack = MutableStateFlow<List<Route>>(listOf(Route.Chats))
    val now get() = stack.value.last()
    fun go(r: Route) = stack.update { s ->
        when {
            // The main places have nothing below them.
            r is Route.Chats || r is Route.Threads || r is Route.Settings -> if (r == Route.Chats) listOf(r) else listOf(Route.Chats, r)
            // The same place again, e.g. from a quote: only somewhere else in it.
            r is Route.Talk && (s.last() as? Route.Talk)?.place == r.place -> s.dropLast(1) + r
            else -> s + r
        }
    }
    /** From outside, such as a notification: back leads to the list. */
    fun start(r: Route) { stack.value = listOf(Route.Chats, r).distinct() }
    fun replace(r: Route) = stack.update { it.dropLast(1) + r }
    /** False if there is nothing below. */
    fun back(): Boolean { val s = stack.value; if (s.size > 1) stack.value = s.dropLast(1); return s.size > 1 }
    /** After leaving a chat, nothing of it can be shown any more. */
    fun forget(chat: String) = stack.update { s -> s.filterNot { it is Route.Talk && it.place.chat == chat || it is Route.Info && it.chat == chat || it is Route.NewGroup && it.chat == chat }.ifEmpty { listOf(Route.Chats) } }
}

/** What came from another app and still needs a chat. */
data class Shared(val text: String, val files: List<Uri>)

/** One workspace while it is shown. It stays when Android makes the activity anew. */
class CordSession(val app: Context, val kit: Kit, val w: WorkspaceBridge) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val store = Store(w, scope, kit.awake, kit.onScreen)
    val pictures = Pictures(w, scope)
    val files = Files(app)
    val nav = Nav()
    val player by lazy { Player(app, w, scope) }
    val shared = MutableStateFlow<Shared?>(null)
    /** So many files are being made ready. */
    val adding = MutableStateFlow(0)
    /** Tests make one up. */
    var microphone: () -> Microphone = { PhoneMicrophone(app) }
    private val talks = HashMap<String, Talk>()

    fun start() {
        scope.launch { store.run() }
        scope.launch { kit.onScreen.collect { store.setVisible(it); if (!it) { store.saveDrafts(); withContext(Dispatchers.Main) { player.pause() } } } }
        // Chats that are not on the stack any more are not kept up to date.
        scope.launch {
            nav.stack.collect { s ->
                val there = s.mapNotNull { (it as? Route.Talk)?.place }.toSet()
                synchronized(talks) { talks.values.filter { it.place !in there }.also { talks.values.removeAll(it.toSet()) } }.forEach { it.close(); store.close(it.place) }
                store.look((s.last() as? Route.Talk)?.place)
            }
        }
    }
    /** The place that the user sees now. */
    fun looking(): Place? = if (kit.onScreen.value) (nav.now as? Route.Talk)?.place else null
    /** Keeps the notifications as they should be, also while the app is on the screen: other chats go on. */
    @OptIn(kotlinx.coroutines.FlowPreview::class)
    fun tell(n: Notifier) {
        scope.launch {
            kotlinx.coroutines.flow.combine(store.version, nav.stack, kit.onScreen) { v, s, on -> Triple(v, s.last(), on) }.debounce(300)
                .collect { try { n.update(w, looking()) } catch (e: BridgeException) { android.util.Log.i(LOG, "notifications: $e") } }
        }
        scope.launch { kit.networks.drop(1).collect { store.tryNow() } }
    }
    /** What another app has shared, into the field of a chat. */
    suspend fun take(s: Shared, chat: String) {
        shared.value = null
        val p = Place(chat)
        if (s.text.isNotEmpty()) store.setDraft(p.key) { d -> d.copy(text = listOf(d.text, s.text).filter { it.isNotBlank() }.joinToString("\n")) }
        nav.start(Route.Talk(p))
        for (u in s.files) {
            if (store.draft(p.key).files.size >= MOST_FILES) { say("A message can have up to $MOST_FILES files."); break }
            adding.value += 1
            try { val f = files.take(u, true); store.setDraft(p.key) { it.copy(files = it.files + f) } } catch (e: NoFile) { say(e.reason) } finally { adding.value -= 1 }
        }
    }
    /** For the user, from work without a screen. */
    val said = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 8)
    fun say(text: String) { said.tryEmit(text) }
    fun talk(p: Place): Talk = synchronized(talks) { talks.getOrPut(p.key) { Talk(store, p, scope) } }
    fun end() { scope.cancel(); pictures.forget() }
}
