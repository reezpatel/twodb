package io.twodb.keeper

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/** Receives another app's explicit Share action, including a cold/offline process. */
class ShareActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    NativeBootstrap.start(this) { receive() }
  }
  private fun receive() {
    if (!NativeIntake.isReady()) {
      Toast.makeText(this, "Keeper is still opening. Please share again in a moment.", Toast.LENGTH_LONG).show()
      finish()
      return
    }
    try {
      val request = Incoming.fromShare(this, intent)
      NativeIntake.begin(this, request)
      // Saving is acknowledged only by native completion; Android may keep this short-lived
      // activity or recreate it, while the process-local encrypted save continues.
      finish()
      overridePendingTransition(0, 0)
    } catch (e: Exception) {
      Toast.makeText(this, e.message ?: "Keeper could not read this share.", Toast.LENGTH_LONG).show()
      setResult(RESULT_CANCELED)
      finish()
      overridePendingTransition(0, 0)
    }
  }
}
