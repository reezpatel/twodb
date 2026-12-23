package io.twodb.inkeep

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Answers `ACTION_CREATE_SHORTCUT`, which is how SnapKeyMap's "App shortcut…" picker lists us
 * (`SnapAction.OpenShortcut` stores the returned intent URI). Returns a "Pin screenshot" shortcut
 * whose intent launches [CaptureActivity].
 */
class ShortcutCreatorActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NativeBridge.install(applicationContext)
        val capture = CaptureActivity.intent(this)
        val result = Intent()
            .putExtra(Intent.EXTRA_SHORTCUT_NAME, getString(R.string.shortcut_pin_screenshot))
            .putExtra(Intent.EXTRA_SHORTCUT_ICON_RESOURCE, Intent.ShortcutIconResource.fromContext(this, R.mipmap.ic_launcher))
            .putExtra(Intent.EXTRA_SHORTCUT_INTENT, capture)
        setResult(RESULT_OK, result)
        finish()
        overridePendingTransition(0, 0)
    }
}

