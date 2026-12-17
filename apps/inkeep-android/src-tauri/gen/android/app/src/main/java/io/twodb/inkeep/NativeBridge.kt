package io.twodb.inkeep

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings

/**
 * Kotlin side of the Rust `native` module (`src-tauri/src/native.rs`). Static methods only; the
 * application context is registered by [InkeepApp].
 */
object NativeBridge {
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
}

