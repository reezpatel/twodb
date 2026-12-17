package io.twodb.inkeep

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.graphics.ColorSpace
import android.hardware.HardwareBuffer
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executor

/**
 * Minimal accessibility service whose only job is [captureScreen]: `takeScreenshot` hands us the
 * display's pixels directly — no system flash, no shutter sound, nothing written to the gallery —
 * which is what the Snap Key flow needs (the overlay animation is ours, in `CaptureActivity`).
 *
 * No event handling, no gestures, no key filtering: it does nothing unless the user triggers a
 * capture from Inkeep. See `res/xml/accessibility_service.xml` for the declared capabilities.
 */
class InkeepAccessibilityService : AccessibilityService() {
    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    companion object {
        @Volatile
        var instance: InkeepAccessibilityService? = null
            private set

        /** True when the service is bound, so a capture can be silent. */
        fun available(): Boolean = instance != null

        /** True when the user has enabled the service in Accessibility settings (it may still be binding). */
        fun enabledInSettings(context: Context): Boolean = runCatching {
            val enabled = android.provider.Settings.Secure.getString(context.contentResolver, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
            enabled.split(':').any { it.equals("${context.packageName}/${InkeepAccessibilityService::class.java.name}", ignoreCase = true) }
        }.getOrDefault(false)

        /**
         * Silently captures the default display into a PNG in `cacheDir`. Calls [done] on the main
         * thread with the file path, or `null` plus a reason when it could not (service off,
         * Android < 11, secure window, or the system's minimum interval between captures).
         */
        fun captureScreen(context: Context, done: (File?, String?) -> Unit) {
            val service = instance ?: return done(null, "Screenshot access is off")
            if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.R) return done(null, "Needs Android 11")
            val displayId = (context.getSystemService(Context.DISPLAY_SERVICE) as android.hardware.display.DisplayManager)
                .getDisplay(Display.DEFAULT_DISPLAY)?.displayId ?: Display.DEFAULT_DISPLAY
            val callback = object : TakeScreenshotCallback {
                override fun onSuccess(screenshot: AccessibilityService.ScreenshotResult) {
                    done(writeResult(context, screenshot), null)
                }

                override fun onFailure(errorCode: Int) {
                    done(null, reason(errorCode))
                }
            }
            runCatching { service.takeScreenshot(displayId, mainExecutor(context), callback) }
                .onFailure { e -> done(null, e.message ?: "Screenshot failed") }
        }

        private fun reason(code: Int): String = when (code) {
            ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> "Too soon after the last screenshot"
            ERROR_TAKE_SCREENSHOT_SECURE_WINDOW -> "This screen is protected"
            ERROR_TAKE_SCREENSHOT_NO_ACCESSIBILITY_ACCESS -> "Screenshot access is off"
            else -> "Screenshot failed ($code)"
        }

        private fun mainExecutor(context: Context): Executor =
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) context.mainExecutor else Executor { run -> Handler(Looper.getMainLooper()).post(run) }

        /** Decodes the HardwareBuffer (ARGB_8888, possibly with a row stride) into a PNG file. */
        private fun writeResult(context: Context, result: AccessibilityService.ScreenshotResult): File? {
            val buffer: HardwareBuffer = result.hardwareBuffer
            return try {
                val bitmap = Bitmap.wrapHardwareBuffer(buffer, result.colorSpace ?: ColorSpace.get(ColorSpace.Named.SRGB))?.copy(Bitmap.Config.ARGB_8888, false)
                    ?: return null
                val file = File(context.cacheDir, "capture-${System.currentTimeMillis()}.png")
                FileOutputStream(file).use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out) }
                bitmap.recycle()
                file
            } catch (_: Exception) {
                null
            } finally {
                buffer.close()
            }
        }
    }
}

