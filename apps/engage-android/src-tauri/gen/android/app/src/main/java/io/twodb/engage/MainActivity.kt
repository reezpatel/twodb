package io.twodb.engage

import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Tauri host activity. Two ColorOS/Tauri workarounds carried over from Inkeep:
 * - a stable wry activity id per process (OEM relaunches otherwise leave a blank window, tauri#15671);
 * - re-attaching the WebView to `android.R.id.content` and applying the system-bar insets as margins
 *   (Android WebView reports `env(safe-area-inset-*)` as 0).
 */
class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        if (BuildConfig.DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
        if (savedInstanceState == null && !intent.hasExtra(WRY_ACTIVITY_ID)) intent.putExtra(WRY_ACTIVITY_ID, stableActivityId())
        super.onCreate(savedInstanceState)
        current = this
        NativeBridge.install(applicationContext)
        intent?.data?.let { pendingDeepLink = it.toString() }
        flushPendingToRust()
    }

    override fun onWebViewCreate(webView: android.webkit.WebView) {
        val content = findViewById<android.view.ViewGroup>(android.R.id.content) ?: return
        if (webView.parent !== content) {
            (webView.parent as? android.view.ViewGroup)?.removeView(webView)
            content.removeAllViews()
            content.addView(webView, android.view.ViewGroup.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT))
        }
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            if (view.parent == null) return@setOnApplyWindowInsetsListener WindowInsetsCompat.CONSUMED
            val lp = view.layoutParams as? android.view.ViewGroup.MarginLayoutParams
                ?: android.view.ViewGroup.MarginLayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT).also { view.layoutParams = it }
            lp.setMargins(bars.left, bars.top, bars.right, bars.bottom)
            view.requestLayout()
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(webView)
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.data?.let { if (EngageNative.available()) EngageNative.emit(DEEP_LINK_EVENT, it.toString()) else pendingDeepLink = it.toString() }
    }

    /** The user answered a permission dialog: tell the WebView to re-read the status. */
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        EngageNative.emit("engage-status-changed")
    }

    override fun onResume() {
        super.onResume()
        flushPendingToRust()
        EngageNative.emit("engage-status-changed")
    }

    override fun onDestroy() {
        if (current === this) current = null
        super.onDestroy()
    }

    companion object {
        /** Tauri event name; must match `DEEP_LINK_EVENT` in src/lib/auth.ts. */
        const val DEEP_LINK_EVENT = "engage://deep-link"
        private const val WRY_ACTIVITY_ID = "__wryActivityId"

        @Volatile var current: MainActivity? = null
        @Volatile var pendingDeepLink: String? = null

        /** Hands a deep link parked during a cold start to Rust once it is up. */
        fun flushPendingToRust() {
            if (!EngageNative.available()) return
            pendingDeepLink?.let { pendingDeepLink = null; EngageNative.emit(DEEP_LINK_EVENT, it) }
        }

        private val processActivityId = java.util.concurrent.atomic.AtomicInteger(0)

        fun stableActivityId(): Int {
            while (true) {
                val existing = processActivityId.get()
                if (existing != 0) return existing
                val candidate = (System.currentTimeMillis() and 0x7FFFFFFF).toInt().let { if (it == 0) 1 else it }
                if (processActivityId.compareAndSet(0, candidate)) return candidate
            }
        }
    }
}
