package io.twodb.kit

import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/**
 * What an app needs from its Rust library. An app has it as `RustBridge`, whose source is in `bridge/`, because UniFFI writes the types below it for
 * each app anew. Tests make one up.
 */
interface AppBridge {
    fun homes(): List<Home>
    /** The same one each time. */
    suspend fun workspace(home: String): WorkspaceBridge
    /** Gives the address to open in the browser. */
    suspend fun startSignIn(server: String, deviceName: String): String
    suspend fun finishSignIn(link: String): SignedIn
    suspend fun startPairing(server: String, deviceName: String): Pairing
    /** `workspace.unsent` if something would be lost. False if the server could not be told. */
    suspend fun signOut(home: String, loseUnsent: Boolean): Boolean
    /** Waits until a workspace was deleted without the user asking for it. */
    suspend fun nextRemoved(): Removed
    fun setInFront(yes: Boolean)
    fun networkChanged()
}

/** A workspace that is signed in. */
data class Home(val id: String, val server: String, val user: String, val workspace: String)
data class SignedIn(val name: String, val homes: List<String>, val open: String?)
/** [why] is `access_removed` or `away_too_long`. */
data class Removed(val home: Home, val why: String, val lost: Boolean)
interface Pairing {
    val code: String
    val expires: Long
    /** Nothing until somebody has allowed it, then the id of the workspace. */
    suspend fun look(): String?
}

/** `of` says what it is for, such as the id of an attachment. */
data class FileToSend(val of: String, val path: String)

interface WorkspaceBridge {
    val home: Home
    /** Empty until the first sync. */
    suspend fun name(): String
    suspend fun call(method: String, params: JsonElement, files: List<FileToSend> = emptyList()): JsonElement
    /** In these spaces instead of the selected ones. */
    suspend fun callIn(method: String, params: JsonElement, spaces: List<String>): JsonElement
    /** Connected as long as somebody collects it. It ends or fails with the connection. */
    fun stream(method: String, params: JsonElement): Flow<JsonElement>
    /** Which of these tables have changed, by their full names such as `cord__message`. */
    fun watch(tables: List<String>): Flow<Set<String>>
    /** The first one at once. */
    fun states(): Flow<SyncState>
    suspend fun syncNow()
    /** For work in the background. False if there is more to do. */
    suspend fun syncFor(millis: Long): Boolean
    suspend fun refused(): List<Refused>
    /** This one and all before it. */
    suspend fun dismissRefused(id: Long)
    suspend fun uploads(): List<Upload>
    suspend fun retryUpload(file: String)
    /** Fetches it first if it is not on the phone. [version] is `original`, `small` or `large`. */
    suspend fun openFile(table: String, key: List<String>, file: String, version: String): FileBridge
    suspend fun spaces(): List<Pair<String, String>>
    fun selectedSpaces(): List<String>
    suspend fun selectSpaces(ids: List<String>)
}

/** An encrypted file that is only decrypted in memory. */
interface FileBridge : AutoCloseable {
    val size: Long
    val kind: String
    /** At most 1 MB, empty at the end. Not on the thread of the screen. */
    fun read(at: Long, most: Int): ByteArray
}
/** All of it. Null if it has more than [most] bytes. */
fun FileBridge.readAll(most: Long): ByteArray? {
    if (size > most) return null
    val out = java.io.ByteArrayOutputStream(size.toInt().coerceAtLeast(16))
    while (true) out.write(read(out.size().toLong(), 1 shl 20).also { if (it.isEmpty()) return out.toByteArray() })
}

/** What went wrong. Look at [code]; [reason] is for the user. */
class BridgeException(val code: String, val reason: String, val data: String? = null, val detail: String? = null) : Exception(reason) {
    override fun toString() = "$code: $reason" + if (detail != null) " ($detail)" else ""
}
val Throwable.code: String? get() = (this as? BridgeException)?.code
/** For the user. */
val Throwable.words: String get() = (this as? BridgeException)?.reason ?: "Something went wrong."
val Throwable.offline: Boolean get() = code == "server.unreachable"

val KitJson = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = true }

@Serializable data class Problem(val code: String, val message: String)
@Serializable data class Download(val first: Boolean, val bytes: Long, val rows: Long)
/** See `State` in twodb-client. */
@Serializable
data class SyncState(
    val running: Boolean = false, val last_sync: Long? = null, val problem: Problem? = null, val unsent: Boolean = false, val download: Download? = null,
    val refused: Int = 0, val files_waiting: Int = 0, val files_no_space: Int = 0, val files_failed: Int = 0, val days_left: Int? = null, val started_again: Boolean = false,
)
/** An edit that the server did not accept. It is undone already. */
@Serializable data class Refused(val id: Long, val what: String = "", val name: String? = null, val code: String, val message: String, val time: Long, val text: String? = null)
/** A file that the server does not have yet. [state] is waiting, uploading, no_space or failed. */
@Serializable data class Upload(val file: String, val size: Long, val sent: Long, val state: String, val error: Problem? = null)
