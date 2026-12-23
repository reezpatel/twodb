package io.twodb.inkeep

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri

/**
 * Kotlin side of the Rust `native` module (`src-tauri/src/native.rs`). Static methods only; the
 * application context is registered by [InkeepApp].
 */
object NativeBridge {
    private const val CUSTOM_TABS_SERVICE_ACTION = "android.support.customtabs.action.CustomTabsService"

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var foregroundActivity: CaptureActivity? = null

    fun install(context: Context) {
        appContext = context.applicationContext
    }

    @JvmStatic
    fun context(): Context = appContext ?: error("NativeBridge.install() was not called")

    /** True when our accessibility service is enabled and bound (needed for silent screenshots). */
    @JvmStatic
    fun accessibilityEnabled(): Boolean = InkeepAccessibilityService.instance != null

    @JvmStatic
    fun openAccessibilitySettings(context: Context) {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }

    /** Starts the capture flow (same path as the launcher shortcut / deep link). */
    @JvmStatic
    fun startCapture(context: Context) {
        context.startActivity(Intent(context, CaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
    }

    /** Used by the Settings page's "Enable screenshot access" to deep-link to our service. */
    fun accessibilityServiceComponent(): ComponentName = ComponentName(context(), InkeepAccessibilityService::class.java)

    /**
     * Opens `url` in a browser tab (Chrome Custom Tabs when possible) — NOT in a PWA/WebAPK.
     *
     * A plain `ACTION_VIEW` for the Console gets intercepted by the TwoDB PWA when the user has
     * installed it (verified app-links), and the PWA window cannot hand the `inkeep://auth`
     * redirect back to us reliably. We resolve a real browser package and pin the Custom Tabs
     * intent to it; browsers that support Custom Tabs bind the service in their manifest.
     */
    @JvmStatic
    fun openInBrowser(url: String): Boolean {
        val context = context()
        val uri = url.toUri()
        val view = Intent(Intent.ACTION_VIEW, uri)
        val customTabs = Intent(CUSTOM_TABS_SERVICE_ACTION)
        val browsers = context.packageManager.queryIntentActivities(customTabs, 0)
            .map { it.activityInfo.packageName }
            .filter { it != context.packageName }
            // Prefer the user's default browser, then Chrome.
            .sortedBy { pkg ->
                when (pkg) {
                    defaultBrowserPackage(view) -> 0
                    "com.android.chrome" -> 1
                    else -> 2
                }
            }
        for (pkg in browsers) {
            try {
                val intent = CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .setUrlBarHidingEnabled(false)
                    .build()
                    .intent
                    .setData(uri)
                    .setPackage(pkg)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                return true
            } catch (_: Exception) {
                // This browser cannot handle it (disabled, broken binding) — try the next one.
            }
        }
        // No Custom Tabs browser: fall back to whatever the system picks for this URL.
        return try {
            context.startActivity(view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: Exception) {
            false
        }
    }

    /** The user's default browser for `view`, or null when the system would show a chooser. */
    private fun defaultBrowserPackage(view: Intent): String? {
        val resolved = context().packageManager.resolveActivity(view, PackageManager.MATCH_DEFAULT_ONLY) ?: return null
        val pkg = resolved.activityInfo?.packageName ?: return null
        // The generic resolver / PWA(WebAPK) are not browsers we want to bind to.
        return if (pkg == "android" || pkg.startsWith("org.chromium.webapk")) null else pkg
    }
}

