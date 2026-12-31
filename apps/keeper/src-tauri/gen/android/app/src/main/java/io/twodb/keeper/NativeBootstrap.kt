package io.twodb.keeper

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper

/** Brings up Tauri for a cold Android intent without creating a second data repository. */
object NativeBootstrap {
  private const val HEADLESS = "io.twodb.keeper.HEADLESS"
  private val handler = Handler(Looper.getMainLooper())
  private var booting = false
  private var ready = false
  private val waiting = mutableListOf<() -> Unit>()

  fun start(activity: Activity, done: () -> Unit) {
    synchronized(waiting) {
      if (ready || NativeIntake.isReady()) { done(); return }
      waiting += done
      if (booting) return
      booting = true
    }
    activity.startActivity(Intent(activity, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION)
      .putExtra(HEADLESS, true))
    handler.postDelayed({ fail("Keeper is still opening. Please try again.") }, 15_000)
  }

  fun headless(intent: Intent?) = intent?.getBooleanExtra(HEADLESS, false) == true

  fun ready() {
    val actions = synchronized(waiting) {
      ready = true
      booting = false
      waiting.toList().also { waiting.clear() }
    }
    actions.forEach { it() }
  }

  fun fail(message: String) {
    val actions = synchronized(waiting) {
      booting = false
      waiting.toList().also { waiting.clear() }
    }
    if (actions.isNotEmpty()) android.widget.Toast.makeText(
      NativeIntake.context(), message, android.widget.Toast.LENGTH_LONG
    ).show()
    actions.forEach { it() }
  }
}
