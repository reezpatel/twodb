package io.twodb.engage

import android.util.Log
import io.twodb.kit.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*

/** What a change of a table means for the screens. */
enum class Area { Mail, Calendar, Contacts, Sms, Settings }
val TABLES: Map<String, Area> = mapOf(
    Area.Mail to listOf("thread", "thread_label", "message", "message_body", "attachment", "draft", "draft_file"),
    Area.Calendar to listOf("calendar", "calendar_member", "event"),
    Area.Contacts to listOf("contact", "contact_value", "contact_group", "contact_in_group"),
    Area.Sms to listOf("sms_line", "sms_thread", "sms_thread_label", "sms", "sms_file"),
    Area.Settings to listOf("account", "identity", "label", "rule", "sender", "preference"),
).flatMap { (a, all) -> all.map { "engage__$it" to a } }.toMap()

/** What the menus show. */
data class Known(val start: Overview = Overview(), val spaces: List<Pair<String, String>> = emptyList(), val ready: Boolean = false, val error: String? = null)

/** Asks one workspace. The copy on the phone answers nearly all of it, so what is changed is there at once. */
class Store(val w: WorkspaceBridge, private val scope: CoroutineScope, private val onScreen: StateFlow<Boolean>) {
    val me = w.home.user
    val known = MutableStateFlow(Known())
    val sync = MutableStateFlow(SyncState())
    val refused = MutableStateFlow<List<Refused>>(emptyList())
    /** Grow with each change of their area, for whatever shows something of it. */
    private val versions = Area.entries.associateWith { MutableStateFlow(0) }
    fun version(a: Area): StateFlow<Int> = versions.getValue(a)

    //== Asking
    suspend inline fun <reified T> ask(method: String, vararg params: Pair<String, JsonElement>): T = KitJson.decodeFromJsonElement(w.call(method, JsonObject(params.toMap())))
    /** For something without an answer. */
    suspend fun tell(method: String, vararg params: Pair<String, JsonElement>, files: List<FileToSend> = emptyList()): JsonElement = w.call(method, JsonObject(params.toMap()), files)

    //== What happens by itself
    /** As long as this workspace is shown. It only works after something has changed. */
    suspend fun run(): Unit = coroutineScope {
        launch { follow() }
        launch { w.states().collect { now -> sync.value = now; if (now.refused > 0 || refused.value.isNotEmpty()) loadRefused() } }
        launch { overview() }
        launch { synchronize() }
    }
    private suspend fun follow() {
        // Changes that come while the last ones are read wait together. The set alone would not tell of a second change of the same area.
        val waiting = MutableStateFlow<Set<Area>>(emptySet())
        val news = Channel<Unit>(Channel.CONFLATED)
        coroutineScope {
            launch { w.watch(TABLES.keys.toList()).collect { t -> waiting.update { it + t.mapNotNull(TABLES::get) }; news.trySend(Unit) } }
            for (x in news) {
                val now = waiting.getAndUpdate { emptySet() }
                if (now.isEmpty()) continue
                changed(now)
                // Many changes in a row, such as in the first sync, must not keep the phone busy.
                delay(if (onScreen.value) 60 else 1000)
            }
        }
    }
    private suspend fun changed(areas: Set<Area>) {
        for (a in areas) versions.getValue(a).update { it + 1 }
        overview()
    }
    private suspend fun overview() = try {
        val spaces = w.spaces()
        known.value = Known(ask("engage.start"), spaces, true)
    } catch (e: BridgeException) {
        Log.w(LOG, "the menus cannot be read: $e")
        known.update { it.copy(error = if (it.ready) null else e.reason) }
    }
    fun again() { scope.launch { overview(); syncNow() } }
    /** Something that no table says has changed, such as the selected spaces. */
    fun changedAll() { scope.launch { changed(Area.entries.toSet()) } }

    /** A read receipt is a local edit too; a notification must work without a network. */
    suspend fun readSms(thread: String) = tell("engage.sms.change", "ids" to js(listOf(thread)), "place" to js(null as String?), "read" to js(true), "starred" to js(null as Boolean?), "muted" to js(null as Boolean?), "add_labels" to js(emptyList()), "remove_labels" to js(emptyList()))

    /** Asked for several times while one runs, it runs once more. */
    private val wanted = Channel<Unit>(Channel.CONFLATED)
    private suspend fun synchronize() { for (x in wanted) { try { w.syncNow() } catch (e: BridgeException) { Log.i(LOG, "sync: $e") }; delay(100) } }
    fun syncNow() { wanted.trySend(Unit) }

    private suspend fun loadRefused() = try { refused.value = w.refused() } catch (e: BridgeException) { Log.i(LOG, "refused: $e") }
    fun dismiss(id: Long) { scope.launch { try { w.dismissRefused(id) } catch (e: BridgeException) { Log.i(LOG, "$e") }; loadRefused() } }

    /** Looks for new mail at the providers. Without a network it says so. */
    suspend fun look(account: String? = null) { tell("engage.account.refresh", "account" to js(account)); w.syncNow() }

    /** A new thing goes into one space: the first selected one, or the first of all. */
    fun usualSpace(): String? = w.selectedSpaces().firstOrNull() ?: known.value.spaces.firstOrNull()?.first
    /** For the methods that need exactly one space. */
    suspend inline fun <reified T> askIn(space: String?, method: String, vararg params: Pair<String, JsonElement>): T {
        val before = w.selectedSpaces()
        if (space == null || before == listOf(space)) return ask(method, *params)
        return KitJson.decodeFromJsonElement(w.callIn(method, JsonObject(params.toMap()), listOf(space)))
    }
}
fun js(v: String?): JsonElement = JsonPrimitive(v)
fun js(v: Long?): JsonElement = JsonPrimitive(v)
fun js(v: Int): JsonElement = JsonPrimitive(v)
fun js(v: Boolean?): JsonElement = JsonPrimitive(v)
fun js(v: List<String>): JsonElement = JsonArray(v.map(::JsonPrimitive))
inline fun <reified T> row(v: T): JsonElement = KitJson.encodeToJsonElement(v)

/** A list that is loaded page by page. Reading it again keeps as much of it as was there. */
class Pages<T>(private val scope: CoroutineScope, private val keyOf: (T) -> Any, private val load: suspend (after: String?, count: Int) -> Pair<List<T>, String?>) {
    data class State<T>(val all: List<T> = emptyList(), val next: String? = null, val loading: Boolean = true, val error: String? = null)
    val state = MutableStateFlow(State<T>())
    private val line = kotlinx.coroutines.sync.Mutex()

    suspend fun reload() = read {
        val had = state.value.all.size
        var (all, next) = load(null, PAGE)
        while (next != null && all.size < had) { val more = load(next, MOST.coerceAtMost(had - all.size + 1)); all = all + more.first; next = more.second }
        state.value = State(all.distinctBy(keyOf), next, false)
    }
    fun more() {
        if (state.value.next == null || line.isLocked) return
        scope.launch { read { val from = state.value; val after = from.next ?: return@read; val (some, next) = load(after, PAGE); state.value = State((from.all + some).distinctBy(keyOf), next, false) } }
    }
    private suspend fun read(work: suspend () -> Unit) {
        line.lock()
        try { work() } catch (e: BridgeException) { state.update { it.copy(loading = false, error = e.reason) } } finally { line.unlock() }
    }
    private companion object { const val PAGE = 50; const val MOST = 200 }
}

