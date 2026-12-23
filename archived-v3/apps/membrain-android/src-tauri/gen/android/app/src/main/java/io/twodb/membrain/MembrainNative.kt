package io.twodb.membrain

/** Entry points to the Rust core (`src-tauri/src/native.rs`), available once Tauri's setup hook ran. */
object MembrainNative {
    @Volatile private var ready = false

    /** Called from Rust when the core is up; delivers a deep link parked while it booted. */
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
