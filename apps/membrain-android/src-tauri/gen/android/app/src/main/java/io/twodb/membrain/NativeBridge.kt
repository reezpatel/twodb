package io.twodb.membrain

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.content.pm.PackageManager
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri
import org.json.JSONObject

/**
 * The WebView's single door into Kotlin: `call(method, argsJson) -> json`. Rust forwards the Tauri
 * command `native_call` here on Android's UI thread, so every method must be quick.
 */
object NativeBridge {
    private const val CUSTOM_TABS_SERVICE_ACTION = "android.support.customtabs.action.CustomTabsService"

    @Volatile private var appContext: Context? = null

    fun install(context: Context) {
        appContext = context.applicationContext
    }

    @JvmStatic
    fun context(): Context = appContext ?: error("NativeBridge.install() was not called")

    @JvmStatic
    fun call(method: String, argsJson: String): String {
        val ctx = context()
        val args = runCatching { JSONObject(argsJson) }.getOrDefault(JSONObject())
        return when (method) {
            "session.get" -> SessionVault.load(ctx)?.toJson() ?: "null"
            "session.save" -> {
                val session = Session.fromJson(args.toString()) ?: error("invalid session")
                SessionVault.save(ctx, session)
                "true"
            }
            "session.clear" -> { SessionVault.clear(ctx); "true" }
            "browser.open" -> openInBrowser(args.getString("url")).toString()
            else -> error("unknown native method: $method")
        }
    }

    /**
     * Opens `url` in a Custom Tab pinned to a real browser package — NOT the TwoDB PWA/WebAPK, which
     * would intercept the Console URL and could not hand the `membrain://auth` redirect back to us.
     */
    private fun openInBrowser(url: String): Boolean {
        val context = context()
        val uri = url.toUri()
        val view = Intent(Intent.ACTION_VIEW, uri)
        val browsers = context.packageManager.queryIntentActivities(Intent(CUSTOM_TABS_SERVICE_ACTION), 0)
            .map { it.activityInfo.packageName }
            .filter { it != context.packageName }
            .sortedBy { pkg -> when (pkg) { defaultBrowserPackage(view) -> 0; "com.android.chrome" -> 1; else -> 2 } }
        for (pkg in browsers) {
            try {
                val intent = CustomTabsIntent.Builder().setShowTitle(true).build().intent.setData(uri).setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                return true
            } catch (_: Exception) {
                // This browser cannot handle it — try the next one.
            }
        }
        return try {
            context.startActivity(view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun defaultBrowserPackage(view: Intent): String? {
        val pkg = context().packageManager.resolveActivity(view, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName ?: return null
        return if (pkg == "android" || pkg.startsWith("org.chromium.webapk")) null else pkg
    }
}
