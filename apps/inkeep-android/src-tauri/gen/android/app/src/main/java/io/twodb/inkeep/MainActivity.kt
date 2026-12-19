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
    // pushState does not consistently update WebView.canGoBack on Android. The WebView owns the
    // route stack and reports whether it consumed Back; root pages finish the activity normally.
    override val handleBackNavigation: Boolean = false
    private var webView: android.webkit.WebView? = null

    /** Started by [CoreBootstrap] just to bring the Rust core up; goes away as soon as it is ready. */
    private var headless = false

    override fun onCreate(savedInstanceState: Bundle?) {
        headless = intent?.getBooleanExtra(EXTRA_HEADLESS, false) == true
        // Before super.onCreate: Tauri's setup (and with it RustBridge.markReady → flushPendingToRust)
        // runs inside it, and that is what dismisses a headless instance.
        if (headless) headlessInstance = this
        enableEdgeToEdge()
        // Debug builds: expose the WebView to chrome://inspect / adb forward for on-device debugging.
        if (BuildConfig.DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
        if (savedInstanceState == null && !intent.hasExtra(WRY_ACTIVITY_ID)) {
            intent.putExtra(WRY_ACTIVITY_ID, stableActivityId())
        }
        super.onCreate(savedInstanceState)
        NativeBridge.install(applicationContext)
        SessionVault.install(applicationContext)
        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val view = webView
                if (view == null) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                    return
                }
                view.evaluateJavascript("window.__inkeepBack?.() === true") { handled ->
                    if (handled == "true") return@evaluateJavascript
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        })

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
        this.webView = webView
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
     * background shows through them), and the WebView is inset by the system bars so content never
     * sits under them. Android WebView reports `env(safe-area-inset-*)` as 0, so this has to happen
     * natively.
     *
     * The inset is applied as layout MARGINS, not padding: a `WebView` lays its document out over its
     * full bounds and ignores padding for content (padding only moves the scrollbars), so a padded
     * WebView still reports the full window as its viewport. Margins shrink the view itself, which
     * also keeps `<video>`/fixed/sticky layout correct. Insets are consumed here (not dispatched to
     * the WebView) so the page never shrinks twice.
     */
    private fun applySafeArea(webView: android.webkit.WebView) {
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            // Before the first attach there is no layout to inset; insets are re-dispatched on attach.
            if (view.parent == null) return@setOnApplyWindowInsetsListener WindowInsetsCompat.CONSUMED
            // Respect the host layout's own margins (wry attaches with MATCH_PARENT and none).
            val lp = view.layoutParams as? android.view.ViewGroup.MarginLayoutParams ?: android.view.ViewGroup.MarginLayoutParams(
                android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT,
            ).also { view.layoutParams = it }
            lp.setMargins(bars.left, bars.top, bars.right, bars.bottom)
            // The window background (`@color/inkeep_paper`, day/night) shows through the margins behind the bars.
            view.requestLayout()
            android.util.Log.i("InkeepMain", "safe-area margins t=${bars.top} b=${bars.bottom} l=${bars.left} r=${bars.right} view=${view.width}x${view.height}")
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(webView)
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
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
        /** Launch the activity only to initialise the core (share target on a cold process). */
        const val EXTRA_HEADLESS = "io.twodb.inkeep.extra.HEADLESS"
        /** Tauri event name; must match `DEEP_LINK_EVENT` in src/lib/auth.ts. */
        const val DEEP_LINK_EVENT = "inkeep://deep-link"
        /** Must match wry's `WryActivity.ACTIVITY_ID_KEY` (`__wryActivityId`). */
        private const val WRY_ACTIVITY_ID = "__wryActivityId"
        /** Survive the brief window before the Rust core is ready. */
        @Volatile
        var pendingDeepLink: String? = null

        /**
         * Called from `RustBridge.markReady` (the cold-start `onResume` runs before Tauri's setup
         * hook, so nothing else would). Hands a parked deep link to Rust, and dismisses an
         * activity that was started headlessly to bootstrap the core for the share target.
         */
        fun flushPendingToRust() {
            if (!RustBridge.available()) return // retried on the next resume; the core sets up shortly
            pendingDeepLink?.let { pendingDeepLink = null; RustBridge.emit(DEEP_LINK_EVENT, it) }
            headlessInstance?.let { activity ->
                headlessInstance = null
                activity.runOnUiThread {
                    activity.setResult(RESULT_CANCELED)
                    activity.finish()
                    activity.overridePendingTransition(0, 0)
                }
            }
        }

        @Volatile
        private var headlessInstance: MainActivity? = null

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

