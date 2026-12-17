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

