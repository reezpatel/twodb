package io.twodb.keeper

import android.app.Activity
import android.content.Intent
import android.os.Handler
import android.os.Looper
import java.lang.ref.WeakReference

/** Brings up Tauri for a cold Android intent without creating a second data repository. */
object NativeBootstrap {
  private const val HEADLESS = "io.twodb.keeper.HEADLESS"
  private val handler = Handler(Looper.getMainLooper())
  private var booting = false
  private var ready = false
  private var timeout: Runnable? = null
  private var bootstrap: WeakReference<MainActivity>? = null
  private var reusedActivity = false
  private val waiting = mutableListOf<() -> Unit>()

  fun start(activity: Activity, done: () -> Unit) {
    if (ready || NativeIntake.isReady()) { done(); return }
    synchronized(waiting) {
      waiting += done
      if (booting) return
      booting = true
    }
    // MainActivity must remain in the foreground. Tauri registers its native plugins from
    // the activity lifecycle; moving the task back here can leave this Share waiting forever.
    activity.startActivity(Intent(activity, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
      .putExtra(HEADLESS, true))
    timeout = Runnable { fail("Keeper is taking longer to open. Please keep it open and try again.") }
      .also { handler.postDelayed(it, 30_000) }
  }

  fun headless(intent: Intent?) = intent?.getBooleanExtra(HEADLESS, false) == true

  /** The ordinary Keeper window can also be the foreground bootstrap for a cold Share. */
  fun attach(activity: MainActivity, intent: Intent?, existing: Boolean = false) {
    if (headless(intent)) {
      bootstrap = WeakReference(activity)
      reusedActivity = existing
    } else if (bootstrap?.get() === activity) bootstrap = null
  }

  fun detach(activity: MainActivity) {
    if (bootstrap?.get() === activity) bootstrap = null
  }

  fun ready() {
    timeout?.let { handler.removeCallbacks(it) }
    timeout = null
    val actions = synchronized(waiting) {
      ready = true
      booting = false
      waiting.toList().also { waiting.clear() }
    }
    actions.forEach { it() }
  }

  fun fail(message: String) {
    timeout?.let { handler.removeCallbacks(it) }
    timeout = null
    val actions = synchronized(waiting) {
      booting = false
      waiting.toList().also { waiting.clear() }
    }
    if (actions.isNotEmpty()) android.widget.Toast.makeText(
      NativeIntake.context(), message, android.widget.Toast.LENGTH_LONG
    ).show()
    actions.forEach { it() }
    complete(false)
  }

  /** A cold share never leaves a visible Keeper task; an already-open Keeper is only backgrounded. */
  fun complete(ok: Boolean) {
    val activity = bootstrap?.get()
    val reuse = reusedActivity
    bootstrap = null
    reusedActivity = false
    if (activity != null && !activity.isFinishing && !activity.isDestroyed) {
      if (reuse) activity.moveTaskToBack(true) else activity.finish()
    }
  }
}
