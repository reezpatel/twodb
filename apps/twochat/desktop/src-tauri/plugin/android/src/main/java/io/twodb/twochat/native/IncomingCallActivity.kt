package io.twodb.twochat.native

import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import org.json.JSONObject

/** Lock-screen answer/decline screen; no bearer or LiveKit token in its Intent. */
class IncomingCallActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (android.os.Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true) }
    val callId = intent.getStringExtra("callId") ?: return finish()
    val channelId = intent.getStringExtra("channelId") ?: return finish()
    val name = intent.getStringExtra("callerName") ?: "TwoChat"
    val video = intent.getBooleanExtra("video", true)
    val layout = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL; gravity = android.view.Gravity.CENTER; setPadding(48, 48, 48, 48)
      addView(TextView(context).apply { text = name; textSize = 28f })
      addView(TextView(context).apply { text = if (video) "Incoming video call" else "Incoming audio call"; textSize = 18f })
      addView(Button(context).apply { text = "Answer"; setOnClickListener {
        Thread {
          try {
            val body = JSONObject().put("video", video).put("callId", callId)
            val session = TwoChatPlugin.instance?.api?.call("/channels/$channelId/call/join", "POST", body) ?: throw IllegalStateException("TwoChat is still starting")
            runOnUiThread {
              CallController.get(this@IncomingCallActivity).callerName = name
              CallController.get(this@IncomingCallActivity).connect(session)
              IncomingCalls.cancel(this@IncomingCallActivity, callId); finish()
            }
          } catch (e: Exception) { runOnUiThread { IncomingCalls.cancel(this@IncomingCallActivity, callId); finish() } }
        }.start()
      } })
      addView(Button(context).apply { text = "Decline"; setOnClickListener {
        Thread { runCatching { TwoChatPlugin.instance?.api?.call("/channels/$channelId/call", "DELETE", JSONObject()) } }.start()
        IncomingCalls.cancel(this@IncomingCallActivity, callId); finish()
      } })
    }
    setContentView(layout)
  }
}

