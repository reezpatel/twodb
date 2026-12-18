package io.twodb.inkeep

import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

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
        // Cold start through a deep link (`inkeep://auth` from the sign-in Custom Tab, `inkeep://capture`
        // from SnapKeyMap). Rust is not up yet, so park it; `RustBridge.markReady` flushes it.
        intent?.data?.let { pendingDeepLink = it.toString() }
        if (pendingDeepLink != null) android.util.Log.i("InkeepMain", "cold start via deep link: ${intent?.action}")
        flushPending()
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
        applySafeArea(webView)
    }

    /**
     * Edge-to-edge: the window extends under the status and navigation bars (so the app's paper
     * background shows through them), and the WebView is padded by the system bars' insets so
     * content never sits under them. Android WebView reports `env(safe-area-inset-*)` as 0, so this
     * has to happen natively. Insets are consumed here (not dispatched to the WebView) so the page
     * never shrinks twice.
     */
    private fun applySafeArea(webView: android.webkit.WebView) {
        val initial = webView.paddingLeft
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(initial + bars.left, initial + bars.top, initial + bars.right, initial + bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(webView)
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.getParcelableArrayListExtra<Bundle>(EXTRA_SHARE_PAYLOADS)?.let { pendingShare = it }
        intent.data?.let { emitDeepLink(it.toString()) }
        flushPending()
    }

    override fun onResume() {
        super.onResume()
        flushPending()
    }

    private fun flushPending() = flushPendingToRust()

    private fun emitDeepLink(url: String) {
        if (RustBridge.available()) RustBridge.emit(DEEP_LINK_EVENT, url) else pendingDeepLink = url
    }

    companion object {
        const val EXTRA_SHARE_PAYLOADS = "io.twodb.inkeep.extra.SHARE_PAYLOADS"
        /** Tauri event name; must match `DEEP_LINK_EVENT` in src/lib/auth.ts. */
        const val DEEP_LINK_EVENT = "inkeep://deep-link"
        /** Must match wry's `WryActivity.ACTIVITY_ID_KEY` (`__wryActivityId`). */
        private const val WRY_ACTIVITY_ID = "__wryActivityId"
        /** Survive the brief window before the Rust core is ready. */
        @Volatile
        var pendingShare: java.util.ArrayList<Bundle>? = null
        @Volatile
        var pendingDeepLink: String? = null

        /**
         * Hands anything parked before the core was ready to Rust. Static on purpose: the deep link
         * and share payloads live in the process, not the activity, and this is called from
         * `RustBridge.markReady` (the cold-start `onResume` runs before Tauri's setup hook, so
         * nothing else would re-run it). Rust parks deep links natively until the WebView listens.
         */
        fun flushPendingToRust() {
            if (!RustBridge.available()) return // retried on the next resume; the core sets up shortly
            pendingDeepLink?.let { pendingDeepLink = null; RustBridge.emit(DEEP_LINK_EVENT, it) }
            val payloads = pendingShare ?: return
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

