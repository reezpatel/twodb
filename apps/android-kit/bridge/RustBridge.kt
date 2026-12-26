package io.twodb.kit.rust

import android.content.Context
import io.twodb.kit.*
import io.twodb.mobile.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive

/** All work with Rust. It belongs to the process, as what Rust has begun cannot be left halfway. */
private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

private fun known(e: Throwable): Throwable = when (e) {
    is PhoneException.Failed -> BridgeException(e.code, e.reason, e.data, e.detail)
    // A panic in what UniFFI has written, or a workspace that was closed meanwhile.
    is uniffi.InternalException, is IllegalStateException -> BridgeException("internal", "Something went wrong.", detail = e.message)
    else -> e
}
private inline fun <T> here(work: () -> T): T = try { work() } catch (e: Exception) { throw known(e) }
/** What UniFFI writes cannot be cancelled. So it goes on by itself, and only the waiting ends. */
private suspend fun <T> outside(late: (T) -> Unit = {}, work: suspend () -> T): T {
    val done = scope.async { try { Result.success(work()) } catch (e: Exception) { Result.failure(known(e)) } }
    return try { done.await().getOrThrow() } catch (e: CancellationException) {
        scope.launch { done.await().onSuccess(late) }
        throw e
    }
}
/**
 * Never calls `destroy` of what UniFFI has written: a call that begins at the same moment would use memory that is freed already. After `stop`, nothing
 * is left but the object itself, and that goes with the garbage.
 */
private fun <W, T : Any> follow(open: suspend () -> W, stop: (W) -> Unit, next: suspend (W) -> T?): Flow<T> = flow {
    val from = outside(stop, open)
    try { while (true) emit(outside { next(from) } ?: break) } finally { stop(from) }
}

/** The bridge of an app: give it the function `open_..` of its Rust library. Only one for the process. */
class RustBridge private constructor(private val phone: Phone) : AppBridge {
    companion object {
        suspend fun open(context: Context, appLink: String, keepFiles: Long, details: Boolean, open: suspend (PhoneSettings, PhoneKeys) -> Phone): AppBridge {
            // Not in a backup, and gone when the app is removed.
            val folder = context.noBackupFilesDir.resolve("twodb")
            return outside {
                initLog(details)
                RustBridge(open(PhoneSettings(folder.path, appLink, keepFiles.toULong()), PhoneKeys(Store(KeystoreSecrets(context)))))
            }
        }
    }
    private class Store(val of: KeystoreSecrets) : SecretStore {
        private inline fun <T> now(work: () -> T): T = try { work() } catch (e: Exception) { throw SecretException.NotNow(e.message ?: e.javaClass.simpleName) }
        override fun get(name: String) = now { of.get(name) }
        override fun set(name: String, value: String) = now { of.set(name, value) }
        override fun delete(name: String) = now { of.delete(name) }
    }

    override fun homes() = here { phone.homes().map(::home) }
    override suspend fun workspace(home: String): WorkspaceBridge = outside { Workspace(phone.workspace(home)) }
    override suspend fun startSignIn(server: String, deviceName: String) = outside { phone.startSignIn(server, deviceName) }
    override suspend fun finishSignIn(link: String) = outside { phone.finishSignIn(link).let { SignedIn(it.name, it.homes, it.open) } }
    override suspend fun startPairing(server: String, deviceName: String): Pairing = outside {
        val p = phone.startPairing(server, deviceName)
        object : Pairing {
            override val code = p.code()
            override val expires = p.expires()
            override suspend fun look() = outside { p.look() }
        }
    }
    override suspend fun signOut(home: String, loseUnsent: Boolean) = outside { phone.signOut(home, loseUnsent) }
    override suspend fun nextRemoved() = outside { phone.nextRemoved().let { Removed(home(it.home), it.why, it.lost) } }
    override fun setInFront(yes: Boolean) = here { phone.setInFront(yes) }
    override fun networkChanged() = here { phone.networkChanged() }
}
private fun home(h: HomeInfo) = Home(h.id, h.server, h.user, h.workspace)

private class Workspace(val w: PhoneWorkspace) : WorkspaceBridge {
    override val home = home(w.home())
    override suspend fun name() = outside { w.name() }
    override suspend fun call(method: String, params: JsonElement, files: List<io.twodb.kit.FileToSend>) = outside {
        val p = params.toString()
        KitJson.parseToJsonElement(if (files.isEmpty()) w.call(method, p) else w.callWithFiles(method, p, files.map { FileFor(it.of, it.path) }))
    }
    override suspend fun callIn(method: String, params: JsonElement, spaces: List<String>) = outside { KitJson.parseToJsonElement(w.callIn(method, params.toString(), spaces)) }
    override fun stream(method: String, params: JsonElement) = follow({ w.stream(method, params.toString()) }, { it.stop() }, { it.next() }).map(KitJson::parseToJsonElement)
    override fun watch(tables: List<String>) = follow({ w.watch(tables) }, { it.stop() }, { it.next() }).map { it.toSet() }
    override fun states() = follow({ w.watchState() }, { it.stop() }, { it.next() }).map { KitJson.decodeFromString<SyncState>(it) }
    override suspend fun syncNow() = outside { w.syncNow() }
    override suspend fun syncFor(millis: Long) = outside { w.syncFor(millis.toULong()) }
    override suspend fun refused() = outside { KitJson.decodeFromString<List<Refused>>(w.refused()) }
    override suspend fun dismissRefused(id: Long) = outside { w.dismissRefused(id) }
    override suspend fun uploads() = outside { KitJson.decodeFromString<List<Upload>>(w.uploads()) }
    override suspend fun retryUpload(file: String) = outside { w.retryUpload(file) }
    override suspend fun openFile(table: String, key: List<String>, file: String, version: String): FileBridge = outside({ it.close() }) { File(w.openFile(table, key, file, version)) }
    override suspend fun spaces() = outside { (KitJson.parseToJsonElement(w.spaces()) as JsonArray).map { it.jsonArray.let { s -> s[0].jsonPrimitive.content to s[1].jsonPrimitive.content } } }
    override fun selectedSpaces() = here { w.selectedSpaces() }
    override suspend fun selectSpaces(ids: List<String>) = outside { w.selectSpaces(ids) }
}
private class File(val f: PhoneFile) : FileBridge {
    override val size = f.size().toLong()
    override val kind = f.kind()
    private var closed = false
    // Closed while another thread reads, it would use memory that is freed already.
    @Synchronized
    override fun read(at: Long, most: Int): ByteArray {
        if (closed) throw BridgeException("file.unreadable", "This file cannot be read.")
        return here { f.readNow(at.toULong(), most.toUInt()) }
    }
    @Synchronized
    override fun close() {
        if (!closed) f.destroy()
        closed = true
    }
}
