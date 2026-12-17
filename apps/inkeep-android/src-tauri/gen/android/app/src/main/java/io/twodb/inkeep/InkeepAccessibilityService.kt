package io.twodb.inkeep

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent

/**
 * Minimal accessibility service whose only job is [takeScreenshot]: a normal app cannot capture
 * another app's screen, while `GLOBAL_ACTION_TAKE_SCREENSHOT` makes the *system* take a screenshot
 * and write it to MediaStore — the same mechanism SnapKeyMap's own "Take a screenshot" uses.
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

        /** Returns false when the service isn't bound (caller should fall back / prompt). */
        fun takeScreenshot(): Boolean {
            val service = instance ?: return false
            return runCatching { service.takeScreenshot() }.getOrDefault(false)
        }

        private fun AccessibilityService.takeScreenshot(): Boolean = performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT)
    }
}

