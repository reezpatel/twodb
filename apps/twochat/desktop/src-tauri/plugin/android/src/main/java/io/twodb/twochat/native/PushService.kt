package io.twodb.twochat.native

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/** Receives TwoDB's data-only FCM fan-out, even when the WebView is not alive. */
class TwoChatMessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) { DeviceRegistration.sync(this, token) }
  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    if (data["type"] == "call_cancelled") {
      data["callId"]?.let { IncomingCalls.cancel(this, it) }
    } else if (data["type"] == "incoming_call") {
      IncomingCalls.show(this, data)
      TwoChatPlugin.emit("callIncoming", JSONObject(data.toMap()))
    } else {
      val channel = "twochat-messages"
      val manager = getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(NotificationChannel(channel, "TwoChat messages", NotificationManager.IMPORTANCE_DEFAULT))
      val intent = packageManager.getLaunchIntentForPackage(packageName)?.apply { putExtra("deepLink", data["deepLink"]) }
      val pending = intent?.let { PendingIntent.getActivity(this, data["notificationId"].hashCode(), it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
      val notification = NotificationCompat.Builder(this, channel)
        .setContentTitle(data["title"] ?: "TwoChat").setContentText(data["body"].orEmpty())
        .setSmallIcon(android.R.drawable.stat_notify_chat).setAutoCancel(true).setContentIntent(pending).build()
      try { NotificationManagerCompat.from(this).notify(data["notificationId"].hashCode(), notification) } catch (_: SecurityException) { /* User denied notification permission. */ }
    }
  }
}

object IncomingCalls {
  const val CHANNEL = "twochat-incoming-calls-v2"
  fun show(context: Context, data: Map<String, String>) {
    val callId = data["callId"] ?: return
    val expiresAt = data["expiresAt"]?.toLongOrNull() ?: 0L
    if (expiresAt <= System.currentTimeMillis()) return
    val incoming = Intent(context, IncomingCallActivity::class.java).apply {
      putExtra("callId", callId); putExtra("channelId", data["channelId"]); putExtra("callerName", data["callerName"]); putExtra("video", data["video"] == "true"); addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH).apply { description = "Audio and video calls" })
    val fullScreen = PendingIntent.getActivity(context, callId.hashCode(), incoming, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setContentTitle(data["callerName"] ?: "TwoChat").setContentText(if (data["video"] == "true") "Incoming video call" else "Incoming audio call")
      .setSmallIcon(android.R.drawable.stat_sys_phone_call).setPriority(NotificationCompat.PRIORITY_MAX).setCategory(NotificationCompat.CATEGORY_CALL)
      .setFullScreenIntent(fullScreen, true).setOngoing(true).setTimeoutAt(expiresAt).setContentIntent(fullScreen).build()
    try { NotificationManagerCompat.from(context).notify(callId.hashCode(), notification) } catch (_: SecurityException) {}
  }
  fun cancel(context: Context, callId: String) { NotificationManagerCompat.from(context).cancel(callId.hashCode()) }
}

