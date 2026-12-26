package io.twodb.cord

import android.util.Log
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*

/** The part of a place that is in memory, from old to new, without holes. */
data class Loaded(
    val messages: List<MessageInfo> = emptyList(), val before: Boolean = false, val after: Boolean = false, val loading: Boolean = true, val error: String? = null,
    /** Of a thread: the message it hangs on, also if it is not in [messages]. */
    val top: MessageInfo? = null,
)
/** What the lists show. */
data class Known(
    val people: Map<String, Person> = emptyMap(), val chats: Map<String, ChatInfo> = emptyMap(), val preference: Preference? = null, val threads: Int = 0, val ready: Boolean = false, val error: String? = null,
) {
    /** The others who can be written to: people first, then agents. */
    fun others(me: String) = people.values.filter { it.active && it.id != me }.sortedWith(compareByDescending<Person> { it.kind }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.name })
}
/** Where to scroll to: `new`, `end` or the id of a message. */
data class Opened(val key: String, val after: Long? = null)

/** A file that a message will have. It is in the cache of the app until it is sent. */
data class NewFile(val id: String, val path: String, val name: String, val kind: String, val size: Long, val width: Long? = null, val height: Long? = null, val millis: Long? = null, val preview: String = "")
data class Draft(
    val text: String = "", val files: List<NewFile> = emptyList(), val quote: MessageInfo? = null, val editing: MessageInfo? = null,
    /** What was being written before something was edited. */
    val kept: String = "", val also: Boolean = false,
)

/** Everything the screens of one workspace show, and all that they change. The copy on the phone answers nearly all of it, so what is changed is there at once. */
class Store(val w: WorkspaceBridge, private val scope: CoroutineScope, private val awake: StateFlow<Boolean>, private val onScreen: StateFlow<Boolean>, private val retry: Long = 1000) {
    val me = w.home.user
    /** The server tells the devices of a user apart by it. */
    private val device = Ids.new()

    val known = MutableStateFlow(Known())
    val places = MutableStateFlow<Map<String, Loaded>>(emptyMap())
    val drafts = MutableStateFlow<Map<String, Draft>>(emptyMap())
    val uploads = MutableStateFlow<Map<String, Upload>>(emptyMap())
    val sync = MutableStateFlow(SyncState())
    val refused = MutableStateFlow<List<Refused>>(emptyList())
    /** Whether `cord.live` is connected. */
    val live = MutableStateFlow(false)
    /** Who is typing, by the key of the place. */
    val typing = MutableStateFlow<Map<String, Set<String>>>(emptyMap())
    val presence = MutableStateFlow<Map<String, Presence>>(emptyMap())
    /** Grows with each change on this phone, for lists that load themselves. */
    val version = MutableStateFlow(0)

    fun nameOf(id: String) = known.value.people[id]?.name ?: "Somebody who left"

    //== Asking
    private suspend inline fun <reified T> ask(method: String, vararg params: Pair<String, JsonElement>): T = KitJson.decodeFromJsonElement(w.call(method, JsonObject(params.toMap())))
    /** For something without an answer. */
    private suspend fun tell(method: String, vararg params: Pair<String, JsonElement>, files: List<FileToSend> = emptyList()) { w.call(method, JsonObject(params.toMap()), files) }
    private fun js(v: String?) = JsonPrimitive(v)
    private fun js(v: Long?) = JsonPrimitive(v)
    private fun js(v: Boolean) = JsonPrimitive(v)
    private fun js(v: List<String>) = JsonArray(v.map(::JsonPrimitive))
    private inline fun <reified T> row(v: T) = KitJson.encodeToJsonElement(v)

    //== What happens by itself
    /** As long as this workspace is shown. It only works after something has changed. */
    suspend fun run(): Unit = coroutineScope {
        launch { follow() }
        launch { w.states().collect { now -> sync.value = now; if (now.refused > 0 || refused.value.isNotEmpty()) loadRefused() } }
        launch { overview() }
        launch { loadDrafts() }
        launch { awake.collectLatest { if (it) connect() } }
        launch { synchronize() }
        launch { followUploads() }
        launch { looks.collectLatest { delay(50); tellLooking(it) } }
        launch { keepDrafts() }
    }
    /** What is seen comes first, then the lists. */
    private suspend fun follow(): Unit = w.watch(TABLES).conflate().collect {
        version.update { it + 1 }
        refresh()
        overview()
        // Many changes in a row, such as in the first sync, must not keep the phone busy.
        delay(if (onScreen.value) 60 else 1000)
    }
    private suspend fun refresh() = open.toList().forEach { p ->
        quietly("refresh") { val chat = ask<ChatInfo>("cord.chat.get", "id" to js(p.chat)); known.update { it.copy(chats = it.chats + (p.chat to chat)) } }
        line(p.key).withLock { quietly("refresh") { reload(p) } }
    }
    private suspend fun overview() = try {
        val o = ask<Overview>("cord.start")
        known.value = Known(o.people.associateBy { it.id }, o.chats.associateBy { it.id }, o.preference, o.threads, true)
    } catch (e: BridgeException) {
        Log.w(LOG, "the chats cannot be read: $e")
        known.update { it.copy(error = if (it.ready) null else e.reason) }
    }
    fun again() { scope.launch { overview(); syncNow() } }
    private suspend inline fun quietly(what: String, work: () -> Unit) = try { work() } catch (e: BridgeException) { Log.i(LOG, "$what: $e") }

    /** Asked for several times while one runs, it runs once more. */
    private val wanted = Channel<Unit>(Channel.CONFLATED)
    private suspend fun synchronize(): Unit { for (x in wanted) { quietly("sync") { w.syncNow() }; delay(100) } }
    fun syncNow() { wanted.trySend(Unit) }

    //== The live connection
    private val hurry = Channel<Unit>(Channel.CONFLATED)
    /** There may be a network again. */
    fun tryNow() { hurry.trySend(Unit); syncNow() }
    private suspend fun connect() {
        var wait = retry
        try {
            while (true) {
                try {
                    w.stream("cord.live", buildJsonObject { put("device", device) }).silent(SILENCE).collect { piece ->
                        if (!live.value) {
                            // From here on nothing is missed.
                            wait = retry
                            live.value = true
                            presence.value = emptyMap()
                            looks.value = looks.value.copy(turn = looks.value.turn + 1)
                            syncNow()
                        }
                        heard(piece)
                    }
                } catch (e: BridgeException) { Log.i(LOG, "live: $e") }
                offline()
                // Not all phones at the same moment, after the server was away.
                withTimeoutOrNull((wait * (.7 + Math.random() * .6)).toLong()) { hurry.receive() }
                wait = (wait * 2).coerceAtMost(retry * 60)
            }
        } finally { offline() }
    }
    private fun offline() { live.value = false; typing.value = emptyMap(); presence.value = emptyMap() }
    private fun heard(piece: JsonElement) {
        if (piece is JsonPrimitive) { if (piece.content != "Still") syncNow(); return }
        val (what, more) = piece.jsonObject.entries.first()
        val m = more.jsonObject
        fun text(name: String) = m[name]?.jsonPrimitive?.contentOrNull
        when (what) {
            "Typing" -> typed(Place(text("chat")!!, text("thread")).key, text("user")!!)
            "Presence" -> presence.update { it + (text("user")!! to Presence(m["online"]?.jsonPrimitive?.boolean == true, m["last_seen"]?.jsonPrimitive?.longOrNull)) }
            // How far others have read is not urgent.
            "Receipt" -> if (receipts?.isActive != true) receipts = scope.launch { delay(1500); syncNow() }
            else -> syncNow()
        }
    }
    private var receipts: Job? = null
    private fun typed(key: String, user: String) {
        if (user == me) return
        typing.update { it + (key to it[key].orEmpty() + user) }
        typists.remove("$key $user")?.cancel()
        typists["$key $user"] = scope.launch { delay(6000); notTyping(key, user) }
    }
    private val typists = java.util.concurrent.ConcurrentHashMap<String, Job>()
    private fun notTyping(key: String, user: String) = typing.update { all -> val left = all[key].orEmpty() - user; if (left.isEmpty()) all - key else all + (key to left) }

    //== What the user looks at
    private data class Look(val place: Place? = null, val hidden: Boolean = false, val turn: Int = 0)
    private val looks = MutableStateFlow(Look())
    /** Nothing: no chat is on the screen. */
    val looking: Place? get() = looks.value.takeIf { onScreen.value }?.place
    fun look(place: Place?) = looks.update { it.copy(place = place) }
    /** The user has left the app or is back. */
    fun setVisible(visible: Boolean) { looks.update { it.copy(hidden = !visible) }; if (visible) tryNow() }
    private suspend fun tellLooking(l: Look) {
        if (!live.value) return
        val p = l.place.takeIf { !l.hidden }
        quietly("looking") { tell("cord.live.looking", "device" to js(device), "chat" to js(p?.chat), "thread" to js(p?.thread), "hidden" to js(l.hidden)) }
    }
    private var lastTyped = 0L
    fun typing(place: Place, now: Long = System.currentTimeMillis()) {
        if (!live.value || now - lastTyped in 0..2999) return
        lastTyped = now
        scope.launch { quietly("typing") { tell("cord.live.typing", "chat" to js(place.chat), "thread" to js(place.thread)) } }
    }
    private val reads = java.util.concurrent.ConcurrentHashMap<String, Long>()
    /** Everything up to this number was on the screen. */
    fun seen(place: Place, number: Long) {
        val mine = known.value.chats[place.chat]?.mine
        if (!onScreen.value || number <= (reads[place.key] ?: 0) && !(mine?.unread_mark == true && place.thread == null)) return
        // While scrolling, only the last one matters.
        val first = reads.put(place.key + " wait", number) == null
        reads.merge(place.key, number, ::maxOf)
        if (first) scope.launch {
            delay(250)
            val upTo = reads.remove(place.key + " wait") ?: return@launch
            quietly("read") { read(place, upTo) }
        }
    }
    suspend fun read(place: Place, number: Long) = tell("cord.message.read", "chat" to js(place.chat), "thread" to js(place.thread), "number" to js(number))
    suspend fun readAll(chat: String) = read(Place(chat), known.value.chats[chat]?.last?.message?.number ?: 0)

    //== One place
    /** Those that are on the screen or below another screen. They are kept up to date. */
    private val open = java.util.concurrent.CopyOnWriteArrayList<Place>()
    private val lines = java.util.concurrent.ConcurrentHashMap<String, Mutex>()
    private fun line(key: String) = lines.getOrPut(key) { Mutex() }
    fun close(place: Place) { open.remove(place); if (place !in open) places.update { it - place.key } }
    private fun put(p: Place, l: Loaded) { if (p in open) places.update { it + (p.key to l) } }

    private suspend fun list(p: Place, count: Int, before: Long? = null, after: Long? = null, around: String? = null): Page {
        val page = ask<Page>("cord.message.list", "chat" to js(p.chat), "thread" to js(p.thread), "before" to js(before), "after" to js(after), "around" to js(around), "count" to JsonPrimitive(count))
        return page.copy(messages = page.messages.asReversed())
    }
    private suspend fun shown(p: Place, page: Page) = Loaded(page.messages, page.more_before, page.more_after, false, top = topOf(p, page.messages))
    private suspend fun topOf(p: Place, messages: List<MessageInfo>): MessageInfo? = p.thread?.let { t -> messages.firstOrNull { it.message.id == t } ?: list(p, 1, around = t).messages.firstOrNull { it.message.id == t } }

    /** Loads a place, or another part of it: around the message [at], or the end. Without it, where the unread ones begin. */
    suspend fun open(p: Place, at: String? = null, end: Boolean = false): Opened {
        if (p !in open) open += p
        places.update { if (p.key in it) it else it + (p.key to Loaded()) }
        return line(p.key).withLock {
            val now = places.value[p.key]
            try {
                when {
                    end -> { if (now == null || now.after || now.error != null || now.loading) put(p, shown(p, list(p, PAGE))); Opened("end") }
                    at != null -> { if (now?.messages?.any { it.message.id == at } != true) put(p, shown(p, list(p, PAGE, around = at))); Opened(at) }
                    else -> openUnread(p)
                }
            } catch (e: BridgeException) {
                // A message that is not there leaves what was shown.
                if (at != null && e.code == "cord.not_found" && now?.messages?.isNotEmpty() == true) throw e
                put(p, Loaded(loading = false, error = e.reason))
                throw e
            }
        }
    }
    private suspend fun openUnread(p: Place): Opened {
        val chat = ask<ChatInfo>("cord.chat.get", "id" to js(p.chat))
        known.update { it.copy(chats = it.chats + (p.chat to chat)) }
        if (p.thread != null) {
            val page = shown(p, list(p, PAGE))
            put(p, page)
            // Only how many are new is known here, not from where on.
            val news = page.top?.thread?.unread ?: 0
            val first = page.messages.filter { it.message.sender_id != me && !it.message.deleted && it.message.id != p.thread }.takeLast(news).firstOrNull()
            return if (news > 0 && first?.message?.number != null) Opened("new", first.message.number - 1) else Opened("end")
        }
        val read = maxOf(chat.mine?.read ?: 0, chat.mine?.cleared ?: 0, reads[p.key] ?: 0)
        if (chat.unread > PAGE - 10) {
            // Too far up for one page, so from there on in both directions.
            val newer = list(p, PAGE, after = read)
            val older = list(p, 20, before = read + 1)
            put(p, Loaded(older.messages + newer.messages, older.more_before, newer.more_after, false))
        } else put(p, shown(p, list(p, PAGE)))
        return if (chat.unread > 0) Opened("new", read) else Opened("end")
    }
    /** The same part again, with what has changed in it. */
    private suspend fun reload(p: Place) {
        val now = places.value[p.key] ?: return
        if (now.loading || now.error != null) return
        val numbers = now.messages.mapNotNull { it.message.number }
        if (numbers.isEmpty()) return put(p, shown(p, list(p, PAGE)))
        val all = ArrayList<MessageInfo>()
        var from = numbers.min() - 1
        var after: Boolean
        do {
            val page = list(p, MOST_AT_ONCE, after = from, before = if (now.after) numbers.max() + 1 else null)
            all += page.messages
            after = page.more_after
            from = page.messages.lastOrNull { it.message.number != null }?.message?.number ?: break
        } while (after && (!now.after || from < numbers.max()) && all.size < 2 * MOST)
        // Cleared here or elsewhere, or a thread that has only its first message left.
        if (all.isEmpty()) return put(p, shown(p, list(p, PAGE)))
        put(p, Loaded(all, now.before && list(p, 1, before = numbers.min()).messages.isNotEmpty(), now.after || after, false, top = topOf(p, all)))
    }
    suspend fun older(p: Place) = more(p, true)
    suspend fun newer(p: Place) = more(p, false)
    private suspend fun more(p: Place, up: Boolean) = line(p.key).withLock {
        val now = places.value[p.key] ?: return@withLock
        if (now.loading || (if (up) !now.before else !now.after)) return@withLock
        val numbers = now.messages.mapNotNull { it.message.number }
        quietly("more") {
            val page = if (up) list(p, PAGE, before = numbers.min()) else list(p, PAGE, after = numbers.max())
            val all = if (up) page.messages + now.messages else now.messages + page.messages
            val extra = (all.size - MOST).coerceAtLeast(0)
            // What is far away on the other side is loaded again when it is needed.
            put(p, now.copy(
                messages = if (up) all.dropLast(extra) else all.drop(extra),
                before = if (up) page.more_before else now.before || extra > 0, after = if (up) now.after || extra > 0 else page.more_after,
            ))
        }
    }
    /** Somewhere in a long chat, while the scroll bar is pulled. Gives the message to show. */
    suspend fun openAt(p: Place, number: Long): String? = line(p.key).withLock {
        val now = places.value[p.key] ?: return@withLock null
        fun nearest(l: List<MessageInfo>) = l.lastOrNull { (it.message.number ?: Long.MAX_VALUE) <= number }?.message?.id ?: l.firstOrNull()?.message?.id
        val numbers = now.messages.mapNotNull { it.message.number }
        if (numbers.isNotEmpty() && number in numbers.min()..numbers.max()) return@withLock nearest(now.messages)
        try {
            val older = list(p, PAGE / 2, before = number + 1)
            val newer = list(p, PAGE / 2, after = number)
            val all = older.messages + newer.messages
            if (all.isEmpty()) null else { put(p, Loaded(all, older.more_before, newer.more_after, false, top = now.top)); nearest(all) }
        } catch (e: BridgeException) { Log.i(LOG, "at $number: $e"); null }
    }

    //== Writing
    fun draft(key: String) = drafts.value[key] ?: Draft()
    fun setDraft(key: String, change: (Draft) -> Draft) = drafts.update { all -> val d = change(all[key] ?: Draft()); if (d == Draft()) all - key else all + (key to d) }
    private suspend fun loadDrafts() = quietly("drafts") {
        val saved = ask<Map<String, String>>("cord.device.drafts")
        drafts.update { now -> saved.mapValues { Draft(it.value) } + now }
        kept = saved
    }
    private var kept: Map<String, String>? = null
    /** Only the text, and not while somebody types. */
    private suspend fun keepDrafts(): Unit = drafts.collectLatest { delay(600); saveDrafts() }
    suspend fun saveDrafts() {
        val old = kept ?: return
        val new = drafts.value.mapValues { (_, d) -> if (d.editing != null) d.kept else d.text }.filterValues { it.isNotBlank() }
        for (k in old.keys + new.keys) if (old[k] != new[k]) quietly("draft") { tell("cord.device.save_draft", "place" to js(k), "text" to js(new[k].orEmpty())) }
        kept = new
    }

    /** It is on the phone when this returns, and goes to the server as soon as there is a network. */
    suspend fun send(p: Place, text: String, files: List<NewFile> = emptyList(), quote: String? = null, also: Boolean = false, voice: Boolean = false): String {
        val m = Message(Ids.new(), p.chat, null, p.thread, p.thread != null && also, quote, me, if (voice) "voice" else "text", text, sent_at = System.currentTimeMillis())
        val rows = files.mapIndexed { i, f -> Attachment(f.id, p.chat, m.id, null, f.name, f.kind, f.size, f.width, f.height, f.millis, f.preview, "${'a' + i / 26}${'a' + i % 26}") }
        tell("cord.message.send", "message" to row(m), "attachments" to row(rows), files = files.map { FileToSend(it.id, it.path) })
        files.forEach { java.io.File(it.path).delete() }
        return m.id
    }
    suspend fun edit(id: String, text: String) = tell("cord.message.edit", "id" to js(id), "text" to js(text))
    suspend fun delete(id: String) = tell("cord.message.delete", "id" to js(id))
    suspend fun react(m: MessageInfo, emoji: String) = tell("cord.message.react", "message" to js(m.message.id), "emoji" to js(emoji), "on" to js(m.reactions.none { it.user_id == me && it.emoji == emoji }))
    suspend fun star(id: String, on: Boolean) = tell("cord.message.star", "message" to js(id), "on" to js(on))
    suspend fun pin(id: String, on: Boolean) = tell("cord.message.pin", "message" to js(id), "on" to js(on))
    suspend fun followThread(id: String, on: Boolean) = tell("cord.thread.follow", "message" to js(id), "on" to js(on))
    suspend fun receipts(id: String): List<Receipt> = ask("cord.message.receipts", "message" to js(id))
    /** [to] are chats. */
    suspend fun forward(key: String, messages: List<String>, to: List<String>) = tell("cord.message.forward", "key" to js(key), "messages" to js(messages), "to" to js(to))

    //== Chats and people
    private fun learn(c: ChatInfo) = c.also { known.update { k -> k.copy(chats = k.chats + (c.id to c)) } }
    suspend fun direct(user: String): String = learn(ask("cord.chat.direct", "user" to js(user))).id
    suspend fun group(id: String, title: String, members: List<String>): String = learn(ask("cord.chat.group", "id" to js(id), "title" to js(title), "members" to js(members))).id
    suspend fun saveChat(chat: Chat, picture: NewFile? = null) =
        if (picture == null) tell("cord.chat.save", "chat" to row(chat)) else tell("cord.chat.save", "chat" to row(chat), "kind" to js(picture.kind), files = listOf(FileToSend("picture", picture.path)))
    suspend fun add(chat: String, users: List<String>) = tell("cord.chat.add", "chat" to js(chat), "users" to js(users))
    suspend fun remove(chat: String, user: String) = tell("cord.chat.remove", "chat" to js(chat), "user" to js(user))
    suspend fun setAdmin(chat: String, user: String, admin: Boolean) = tell("cord.chat.set_admin", "chat" to js(chat), "user" to js(user), "admin" to js(admin))
    suspend fun leave(chat: String) = tell("cord.chat.leave", "chat" to js(chat))
    suspend fun deleteChat(chat: String) = tell("cord.chat.delete", "chat" to js(chat))
    suspend fun saveMine(chat: String, change: (Mine) -> Mine) {
        // As it is now, or a change of another device would be undone.
        val now = ask<ChatInfo>("cord.chat.get", "id" to js(chat)).mine ?: Mine(me, chat)
        tell("cord.chat.save_mine", "mine" to row(change(now)))
    }
    suspend fun clear(chat: String) {
        val last = ask<ChatInfo>("cord.chat.get", "id" to js(chat)).last?.message?.number ?: return
        saveMine(chat) { it.copy(cleared = maxOf(it.cleared, last)) }
    }
    suspend fun savePerson(about: String, picture: String?, file: NewFile? = null) =
        if (file == null) tell("cord.person.save", "about" to js(about), "picture" to js(picture)) else tell("cord.person.save", "about" to js(about), "picture" to JsonNull, "kind" to js(file.kind), files = listOf(FileToSend("picture", file.path)))
    val usual get() = Preference(Ids.derived("cord.preference", me), me, time_zone = java.time.ZoneId.systemDefault().id)
    suspend fun savePreference(change: (Preference) -> Preference) = tell("cord.preference.save", "preference" to row(change(known.value.preference ?: usual)))

    //== Lists
    suspend fun search(text: String, chat: String?, by: String?, after: String?, count: Int): Page = ask("cord.search", "text" to js(text), "chat" to js(chat), "sender" to js(by), "after" to js(after), "count" to JsonPrimitive(count))
    suspend fun threads(unread: Boolean, after: String?, count: Int): Page = ask("cord.thread.list", "unread" to js(unread), "after" to js(after), "count" to JsonPrimitive(count))
    suspend fun starred(after: String?, count: Int): Page = ask("cord.message.starred", "after" to js(after), "count" to JsonPrimitive(count))
    suspend fun media(chat: String, kind: String, after: String?, count: Int): Page = ask("cord.chat.media", "chat" to js(chat), "kind" to js(kind), "after" to js(after), "count" to JsonPrimitive(count))

    //== Files and what was refused
    /** Only while files are on their way and somebody sees it. It asks the phone, not the server. */
    private suspend fun followUploads() = combine(sync.map { it.files_waiting + it.files_failed + it.files_no_space }.distinctUntilChanged(), onScreen, ::Pair).collectLatest { (n, seen) ->
        do {
            quietly("uploads") { uploads.value = if (n == 0) emptyMap() else w.uploads().associateBy { it.file } }
            delay(700)
        } while (n > 0 && seen)
    }
    suspend fun retry(a: Attachment) { a.file?.let { w.retryUpload(it) }; uploads.value = w.uploads().associateBy { it.file } }
    private suspend fun loadRefused() = quietly("refused") { refused.value = w.refused() }
    fun dismiss(id: Long) { scope.launch { quietly("dismiss") { w.dismissRefused(id) }; loadRefused() } }

    companion object {
        const val PAGE = 60
        /** So many messages are kept of one place. */
        const val MOST = 400
        private const val MOST_AT_ONCE = 200
        /** The server says something at least every 30 seconds. */
        private const val SILENCE = 45_000L
        val TABLES = listOf("person", "chat", "member", "message", "reaction", "attachment", "pin", "receipt", "my_chat", "my_thread", "star", "preference", "call").map { "cord__$it" }
    }
}

/** Ends after so much silence: the connection may only look as if it was there. */
fun <T> Flow<T>.silent(millis: Long): Flow<T> = channelFlow {
    val said = Channel<Unit>(Channel.CONFLATED)
    val from = launch { collect { said.trySend(Unit); send(it) }; said.close() }
    while (true) {
        val next = withTimeoutOrNull(millis) { said.receiveCatching() }
        if (next == null) { from.cancel(); break }
        if (next.isClosed) break
    }
}

/** A list that loads more at its end, and reads itself again when something has changed. */
class Pages(private val scope: CoroutineScope, private val load: suspend (after: String?, count: Int) -> Page) {
    data class State(val messages: List<MessageInfo> = emptyList(), val next: String? = null, val loading: Boolean = true, val error: String? = null)
    val state = MutableStateFlow(State())
    private val line = Mutex()
    fun reload() = scope.launch { line.withLock { get { val p = load(null, state.value.messages.size.coerceIn(50, 200)); State(p.messages, p.next, false) } } }
    fun more() { if (state.value.next != null && !line.isLocked) scope.launch { line.withLock { val now = state.value; if (now.next != null) get { val p = load(now.next, 50); State(now.messages + p.messages, p.next, false) } } } }
    private suspend fun get(work: suspend () -> State) = try { state.value = work() } catch (e: BridgeException) { state.update { it.copy(loading = false, error = e.reason) } }
}
