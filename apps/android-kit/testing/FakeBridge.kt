package io.twodb.kit.testing

import io.twodb.kit.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import java.util.concurrent.CopyOnWriteArrayList

fun wrong(code: String, reason: String = "Because of $code.") = BridgeException(code, reason)
val unreachable get() = wrong("server.unreachable", "The server cannot be reached.")

/** A Rust library for tests, without Rust. An app compiles this folder into its tests, as `bridge/` into itself. */
class FakeBridge(vararg first: WorkspaceBridge) : AppBridge {
    val all = CopyOnWriteArrayList(first.toList())
    val removed = Channel<Removed>(Channel.UNLIMITED)
    val calls = CopyOnWriteArrayList<String>()
    var inFront: Boolean? = null
    var networks = 0
    /** Thrown by whatever is asked next, as long as it is set. */
    var fail: Exception? = null
    /** A workspace with something that was not sent, by its id. */
    val unsent = mutableSetOf<String>()
    /** What a sign-in gives. */
    var next: WorkspaceBridge? = null
    /** Another workspace of the same person, which comes with it but is not to be opened. */
    var beside: WorkspaceBridge? = null
    var told = true
    /** Null as long as nobody has allowed the code. */
    var allowed = CompletableDeferred<WorkspaceBridge>()

    private fun said(what: String) { calls += what; fail?.let { throw it } }
    override fun homes() = all.map { it.home }
    override suspend fun workspace(home: String): WorkspaceBridge { said("workspace $home"); return all.firstOrNull { it.home.id == home } ?: throw wrong("home.not_found") }
    override suspend fun startSignIn(server: String, deviceName: String): String { said("sign in $server"); return "https://$server/sign-in" }
    override suspend fun finishSignIn(link: String): SignedIn { said("finish $link"); val w = next!!; val new = listOfNotNull(beside, w); all += new; return SignedIn("Asha", new.map { it.home.id }, w.home.id) }
    override suspend fun startPairing(server: String, deviceName: String): Pairing {
        said("pair $server")
        return object : Pairing {
            override val code = "ABCD-EFGH"
            override val expires = Long.MAX_VALUE
            @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
            override suspend fun look(): String? { said("look"); return if (allowed.isCompleted) allowed.getCompleted().let { all.addIfAbsent(it); it.home.id } else null }
        }
    }
    override suspend fun signOut(home: String, loseUnsent: Boolean): Boolean {
        said("sign out $home $loseUnsent")
        if (home in unsent && !loseUnsent) throw wrong("workspace.unsent")
        all.removeIf { it.home.id == home }
        return told
    }
    override suspend fun nextRemoved(): Removed = removed.receive().also { r -> all.removeIf { it.home.id == r.home.id } }
    override fun setInFront(yes: Boolean) { inFront = yes }
    override fun networkChanged() { networks++ }
}

/** One workspace. Tests of an app override [answer], or give [answers]. */
open class FakeWorkspace(id: String = "home-1", user: String = "me", server: String = "https://twodb.example.com") : WorkspaceBridge {
    data class Call(val method: String, val params: JsonElement, val files: List<FileToSend>)

    override val home = Home(id, server, user, "workspace-$id")
    var called = "Garden"
    val calls = CopyOnWriteArrayList<Call>()
    val answers = HashMap<String, (JsonElement) -> JsonElement>()
    val state = MutableStateFlow(SyncState(last_sync = 1))
    val changes = MutableSharedFlow<Set<String>>(extraBufferCapacity = 1000)
    /** How long each call takes, in milliseconds. */
    var takes = 0L
    /** What the streams that are open now hear. */
    val streams = CopyOnWriteArrayList<Channel<JsonElement>>()
    /** Whether a stream can be opened. */
    var reachable = true
    var streamsOpened = 0
    var syncs = 0
    /** What [syncFor] says. */
    var finished = true
    val waiting = CopyOnWriteArrayList<Refused>()
    val sending = CopyOnWriteArrayList<Upload>()
    val files = HashMap<String, ByteArray>()
    val opened = CopyOnWriteArrayList<String>()
    var chosen = emptyList<String>()

    open fun answer(method: String, params: JsonElement): JsonElement = answers[method]?.invoke(params) ?: JsonNull
    fun of(method: String) = calls.filter { it.method == method }.map { it.params }

    override suspend fun name() = called
    override suspend fun call(method: String, params: JsonElement, files: List<FileToSend>): JsonElement { calls += Call(method, params, files); kotlinx.coroutines.delay(takes); return answer(method, params) }
    /** The spaces of the calls that named some. */
    val inSpaces = CopyOnWriteArrayList<Pair<String, List<String>>>()
    override suspend fun callIn(method: String, params: JsonElement, spaces: List<String>): JsonElement { inSpaces += method to spaces; return call(method, params) }
    override fun stream(method: String, params: JsonElement): Flow<JsonElement> = flow {
        streamsOpened++
        if (!reachable) throw unreachable
        val c = Channel<JsonElement>(Channel.UNLIMITED)
        streams += c
        try { for (x in c) emit(x) } finally { streams -= c }
    }
    override fun watch(tables: List<String>): Flow<Set<String>> = changes
    override fun states(): Flow<SyncState> = state
    override suspend fun syncNow() { syncs++; if (!reachable) throw unreachable }
    override suspend fun syncFor(millis: Long): Boolean { syncs++; return finished }
    override suspend fun refused() = waiting.toList()
    override suspend fun dismissRefused(id: Long) { waiting.removeIf { it.id <= id } }
    override suspend fun uploads() = sending.toList()
    override suspend fun retryUpload(file: String) { sending.replaceAll { if (it.file == file) it.copy(state = "waiting", error = null) else it } }
    override suspend fun openFile(table: String, key: List<String>, file: String, version: String): FileBridge {
        opened += "$file $version"
        val bytes = files[file] ?: throw unreachable
        return object : FileBridge {
            override val size = bytes.size.toLong()
            override val kind = "application/octet-stream"
            override fun read(at: Long, most: Int) = if (at >= size) ByteArray(0) else bytes.copyOfRange(at.toInt(), minOf(size, at + most).toInt())
            override fun close() {}
        }
    }
    var inside = emptyList<Pair<String, String>>()
    override suspend fun spaces() = inside
    override fun selectedSpaces() = chosen
    override suspend fun selectSpaces(ids: List<String>) { chosen = ids }
}
