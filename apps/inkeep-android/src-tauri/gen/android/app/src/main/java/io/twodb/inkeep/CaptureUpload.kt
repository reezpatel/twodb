package io.twodb.inkeep

import android.content.Context
import android.content.Intent
import android.widget.Toast

/**
 * Kotlin → Rust hand-off for the capture flow. The Rust core exposes `capture_pin(path, boardId)`;
 * it is reached through the Tauri `AppHandle` that [InkeepApp] registers once the core is up
 * (`RustBridge.capturePin`). When the core is not yet available (very first cold start, before the
 * main activity initialised it) we start the main activity, which initialises the core, and retry.
 */
object CaptureUpload {
    private const val MAX_WAIT_MS = 10_000L

    fun start(context: Context, path: String, boardId: String?, done: (Boolean, String) -> Unit) {
        if (RustBridge.available()) {
            RustBridge.capturePin(path, boardId, done)
            return
        }
        // Bring the core up by launching the main activity (it will background itself), then wait.
        context.startActivity(
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION),
        )
        waitForCore(0, path, boardId, done, context)
    }

    private fun waitForCore(elapsed: Long, path: String, boardId: String?, done: (Boolean, String) -> Unit, context: Context) {
        if (RustBridge.available()) {
            RustBridge.capturePin(path, boardId, done)
            return
        }
        if (elapsed >= MAX_WAIT_MS) {
            Toast.makeText(context, "Inkeep is still starting — try again", Toast.LENGTH_LONG).show()
            done(false, "Inkeep is still starting")
            return
        }
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ waitForCore(elapsed + 200, path, boardId, done, context) }, 200)
    }
}

