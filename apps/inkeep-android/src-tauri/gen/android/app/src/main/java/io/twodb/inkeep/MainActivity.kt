package io.twodb.inkeep

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

/**
 * Tauri host activity (generated `MainActivity : TauriActivity` plus our share hand-off).
 *
 * Stable activity id: wry identifies an activity by `savedInstanceState ?: intent.extras[__wryActivityId]
 * ?: hashCode()` and only creates a WebView for the id Tauri's runtime bound at process start. When
 * Android recreates the activity (OEM relaunch after install, config change the manifest doesn't
 * handle, task removal + relaunch) the new instance gets a fresh `hashCode()`, nothing matches and
 * the window stays blank (tauri-apps/tauri#15671). We pin the id per process so every instance of
 * this activity — including ColorOS's immediate post-install relaunch — shares the original id.
 */
class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        // Debug builds: expose the WebView to chrome://inspect / adb forward for on-device debugging.
        if (BuildConfig.DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
        if (savedInstanceState == null && !intent.hasExtra(WRY_ACTIVITY_ID)) {
            intent.putExtra(WRY_ACTIVITY_ID, stableActivityId())
        }
        super.onCreate(savedInstanceState)
        NativeBridge.install(applicationContext)
        SessionVault.install(applicationContext)
        pendingShare = intent?.getParcelableArrayListExtra<Bundle>(EXTRA_SHARE_PAYLOADS) ?: pendingShare
    }

    /**
     * Some OEM Android builds (ColorOS 17 / SDK 37) can drop the content view wry sets right after
     * `setWebView`, leaving the AppCompat `content` frame empty. Re-attach the WebView to
     * `android.R.id.content` — idempotent when the first attach worked.
     */
    override fun onWebViewCreate(webView: android.webkit.WebView) {
        val content = findViewById<android.view.ViewGroup>(android.R.id.content) ?: return
        if (webView.parent !== content) {
            (webView.parent as? android.view.ViewGroup)?.removeView(webView)
            content.removeAllViews()
            content.addView(webView, android.view.ViewGroup.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT))
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.getParcelableArrayListExtra<Bundle>(EXTRA_SHARE_PAYLOADS)?.let { pendingShare = it }
        intent.data?.let { emitDeepLink(it.toString()) }
        flushPendingShare()
    }

    override fun onResume() {
        super.onResume()
        flushPendingShare()
    }

    private fun flushPendingShare() {
        val payloads = pendingShare ?: return
        if (!RustBridge.available()) return // retried on next resume; the core sets up shortly
        pendingShare = null
        for (p in payloads) {
            val kind = p.getString("kind") ?: continue
            val json = org.json.JSONObject()
                .put("kind", kind)
                .put("path", p.getString("path") ?: org.json.JSONObject.NULL)
                .put("mimeType", p.getString("mimeType") ?: org.json.JSONObject.NULL)
                .put("text", p.getString("text") ?: org.json.JSONObject.NULL)
                .toString()
            RustBridge.emit("inkeep://share", json)
        }
    }

    private fun emitDeepLink(url: String) {
        if (RustBridge.available()) RustBridge.emit("inkeep://deep-link", url)
    }

    companion object {
        const val EXTRA_SHARE_PAYLOADS = "io.twodb.inkeep.extra.SHARE_PAYLOADS"
        /** Must match wry's `WryActivity.ACTIVITY_ID_KEY` (`__wryActivityId`). */
        private const val WRY_ACTIVITY_ID = "__wryActivityId"
        /** Survives the brief window before the Rust core is ready. */
        @Volatile
        var pendingShare: java.util.ArrayList<Bundle>? = null

        private val processActivityId = java.util.concurrent.atomic.AtomicInteger(0)

        /** One id per process: the first activity to start claims it; later instances reuse it. */
        fun stableActivityId(): Int {
            while (true) {
                val current = processActivityId.get()
                if (current != 0) return current
                val candidate = (System.currentTimeMillis() and 0x7FFFFFFF).toInt().let { if (it == 0) 1 else it }
                if (processActivityId.compareAndSet(0, candidate)) return candidate
            }
        }
    }
}

