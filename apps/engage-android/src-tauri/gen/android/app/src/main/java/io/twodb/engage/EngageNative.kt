package io.twodb.engage

/**
 * Entry points to the Rust core (`src-tauri/src/native.rs`), available once Tauri's setup hook ran.
 * Everything here is optional: the SMS receiver and uploader work without the core.
 */
object EngageNative {
    @Volatile private var ready = false

    /** Called from Rust when the core is up; delivers what was parked while it booted. */
    @JvmStatic
    fun markReady() {
        ready = true
        MainActivity.flushPendingToRust()
    }

    @JvmStatic fun available(): Boolean = ready

    @JvmStatic
    external fun nativeEmit(event: String, payload: String)

    /** Tell the WebView something changed. A no-op while the core is not running (nobody is looking). */
    @JvmStatic
    fun emit(event: String, payload: String = "") {
        if (ready) runCatching { nativeEmit(event, payload) }
    }
}
