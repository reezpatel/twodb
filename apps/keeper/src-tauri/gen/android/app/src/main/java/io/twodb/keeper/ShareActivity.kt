package io.twodb.keeper

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/** Receives another app's explicit Share action, including a cold/offline process. */
class ShareActivity : Activity() {
  private var request: Incoming.Request? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    NativeBootstrap.start(this) { receive() }
  }

  private fun receive() {
    if (!NativeIntake.isReady()) {
      fail("Keeper could not open its workspace. Please try again.")
      return
    }
    try {
      // The ShareActivity can be paused while MainActivity initializes Tauri. Read the
      // sender's content grants here, not from a later activity's unrelated intent.
      val request = request ?: Incoming.fromShare(this, intent)
      NativeIntake.begin(this, request)
      this.request = null
      // Saving is acknowledged only by native completion; Android may keep this short-lived
      // activity or recreate it, while the process-local encrypted save continues.
      finish()
      @Suppress("DEPRECATION") overridePendingTransition(0, 0)
    } catch (e: Exception) {
      request?.let { Incoming.discard(it.stableId) }
      request = null
      fail(e.message ?: "Keeper could not read this share.")
    }
  }

  private fun fail(message: String) {
    Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    NativeBootstrap.complete(false)
    setResult(RESULT_CANCELED)
    finish()
    @Suppress("DEPRECATION") overridePendingTransition(0, 0)
  }
}
