package io.twodb.inkeep

import org.json.JSONArray

/**
 * Entry points exported by the Rust core (`src-tauri/src/native.rs`), available once Tauri's setup
 * hook has run. Kotlin calls [nativeCapturePin] which runs the upload on a Rust async task and
 * reports back on the main thread via [complete].
 */
object RustBridge {
    @Volatile
    private var ready = false

    /** Called from Rust when the core (and its AppHandle) is ready. */
    @JvmStatic
    fun markReady() {
        ready = true
        // Anything the activities parked while Rust was booting (deep link / share payload on a cold
        // start) can be delivered now. Rust calls this on the main thread, so this is safe for
        // `RustBridge.emit`, which only forwards to the Tauri runtime.
        MainActivity.flushPendingToRust()
    }

    @JvmStatic
    fun available(): Boolean = ready

    /**
     * Implemented in Rust. Blocks are avoided: Rust spawns the upload and returns immediately, then
     * calls [complete] with the outcome.
     */
    @JvmStatic
    external fun nativeCapturePin(id: Int, path: String, contentType: String, title: String, boardId: String?): Unit

    /** Emit a Tauri event to the WebView (used for share payloads and deep links). */
    @JvmStatic
    external fun emit(event: String, payloadJson: String): Unit

    /**
     * Implemented in Rust. `kind`: "text" (classified as link or note), "image" or "video". For
     * text pass `text`; for media pass `path` (+ `contentType`, `title`). Result via [complete].
     */
    @JvmStatic
    external fun nativeSaveShared(id: Int, kind: String, text: String?, path: String?, contentType: String?, title: String?, boardId: String?): Unit

    fun saveShared(kind: String, text: String?, path: String?, contentType: String?, title: String?, boardId: String?, done: (ok: Boolean, queued: Boolean, message: String) -> Unit) {
        val id = synchronized(pending) { nextId++ }
        synchronized(pending) { pending[id] = done }
        nativeSaveShared(id, kind, text, path, contentType, title, boardId)
    }

    /**
     * Implemented in Rust. Several files → ONE pin (Gallery / Files multi-share). `paths`,
     * `contentTypes` and `fileNames` are parallel (a name may be null); `title` names the pin.
     * Result via [complete].
     */
    @JvmStatic
    external fun nativeSaveSharedMedia(id: Int, pathsJson: String, contentTypesJson: String, fileNamesJson: String, title: String): Unit

    fun saveSharedMedia(paths: List<String>, contentTypes: List<String>, fileNames: List<String?>, title: String, done: (ok: Boolean, queued: Boolean, message: String) -> Unit) {
        val id = synchronized(pending) { nextId++ }
        synchronized(pending) { pending[id] = done }
        // JSONArray(Collection) writes a null element as JSON null — Rust reads it as Option<String>.
        nativeSaveSharedMedia(id, JSONArray(paths).toString(), JSONArray(contentTypes).toString(), JSONArray(fileNames.toList()).toString(), title)
    }

    private var pending: MutableMap<Int, (Boolean, Boolean, String) -> Unit> = mutableMapOf()
    private var nextId = 1

    /** `ok` = landed on the server or is safely queued; `queued` = not on the server yet. */
    fun capturePin(path: String, contentType: String, title: String, boardId: String?, done: (ok: Boolean, queued: Boolean, message: String) -> Unit) {
        val id = synchronized(pending) { nextId++ }
        synchronized(pending) { pending[id] = done }
        nativeCapturePin(id, path, contentType, title, boardId)
    }

    /** Called from Rust with the result for `id`. */
    @JvmStatic
    fun complete(id: Int, ok: Boolean, queued: Boolean, message: String) {
        val cb = synchronized(pending) { pending.remove(id) }
        android.os.Handler(android.os.Looper.getMainLooper()).post { cb?.invoke(ok, queued, message) }
    }
}
