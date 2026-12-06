package io.twodb.twochat.native

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import io.livekit.android.renderer.SurfaceViewRenderer
import io.livekit.android.room.track.VideoTrack

class CallActivity : ComponentActivity() {
  private lateinit var remote: SurfaceViewRenderer
  private lateinit var local: SurfaceViewRenderer
  private lateinit var status: TextView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (android.os.Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true); setTurnScreenOn(true)
    }
    status = TextView(this).apply { text = intent.getStringExtra("callerName") ?: "TwoChat call"; textSize = 20f; gravity = Gravity.CENTER; setTextColor(Color.WHITE) }
    remote = SurfaceViewRenderer(this)
    local = SurfaceViewRenderer(this)
    val root = FrameLayout(this).apply { setBackgroundColor(Color.rgb(15, 23, 42)); addView(remote, FrameLayout.LayoutParams(-1, -1)); addView(status, FrameLayout.LayoutParams(-1, 100, Gravity.TOP)); addView(local, FrameLayout.LayoutParams(280, 400, Gravity.TOP or Gravity.END).apply { setMargins(24, 110, 24, 24) }) }
    val controls = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER
      addView(Button(context).apply { text = "Mute"; setOnClickListener { TwoChatPlugin.instance?.setMuted(true) } })
      addView(Button(context).apply { text = "Camera"; setOnClickListener { TwoChatPlugin.instance?.toggleCamera() } })
      addView(Button(context).apply { text = "End"; setOnClickListener { TwoChatPlugin.instance?.endCurrentCall(); finish() } })
    }
    root.addView(controls, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { bottomMargin = 64 })
    setContentView(root)
    ensureMediaPermissions()
  }
  override fun onResume() {
    super.onResume(); current = this
    CallController.get(this).let { it.attachRemote(remote); it.attachLocal(local) }
  }
  override fun onPause() { if (current === this) current = null; remote.release(); local.release(); super.onPause() }
  fun attach(track: io.livekit.android.room.track.Track) { if (track is VideoTrack) runOnUiThread { track.addRenderer(remote) } }
  private fun ensureMediaPermissions() {
    val permissions = buildList {
      if (ContextCompat.checkSelfPermission(this@CallActivity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) add(Manifest.permission.RECORD_AUDIO)
      if (CallController.get(this@CallActivity).video && ContextCompat.checkSelfPermission(this@CallActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) add(Manifest.permission.CAMERA)
    }
    if (permissions.isNotEmpty()) ActivityCompat.requestPermissions(this, permissions.toTypedArray(), 41)
  }
  companion object {
    var current: CallActivity? = null
      private set
    fun present(context: Context) {
      context.startActivity(Intent(context, CallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }
  }
}

