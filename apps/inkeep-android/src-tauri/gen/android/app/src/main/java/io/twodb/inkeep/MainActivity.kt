package io.twodb.inkeep

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

/**
 * Tauri host activity (generated `MainActivity : TauriActivity` plus our share hand-off).
 *
 * Share payloads arrive from [ShareActivity] as Bundles; they are emitted to the WebView as a
 * `inkeep://share` Tauri event, consumed once by the React `ShareReceiver`.
 */
class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        // Debug builds: expose the WebView to chrome://inspect / adb forward for on-device debugging.
        if (BuildConfig.DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
        super.onCreate(savedInstanceState)
        NativeBridge.install(applicationContext)
        SessionVault.install(applicationContext)
        pendingShare = intent?.getParcelableArrayListExtra<Bundle>(EXTRA_SHARE_PAYLOADS) ?: pendingShare
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.getParcelableArrayListExtra<Bundle>(EXTRA_SHARE_PAYLOADS)?.let { pendingShare = it }
        intent.data?.let { emitDeepLink(it.toString()) }
        flushPendingShare()
    }

    override fun onWebViewCreate(webView: android.webkit.WebView) {
        // Observed on ColorOS 17 / SDK 37: the content view wry sets can end up detached, leaving an
        // empty AppCompat `content` frame. Re-attach here; idempotent when the first attach worked.
        val content = findViewById<android.view.ViewGroup>(android.R.id.content) ?: return
        if (webView.parent !== content) {
            (webView.parent as? android.view.ViewGroup)?.removeView(webView)
            content.removeAllViews()
            content.addView(webView, android.view.ViewGroup.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT))
        }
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
        /** Survives the brief window before the Rust core is ready. */
        @Volatile
        var pendingShare: java.util.ArrayList<Bundle>? = null
    }
}

