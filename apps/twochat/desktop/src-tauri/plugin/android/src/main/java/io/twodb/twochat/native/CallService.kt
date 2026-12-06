package io.twodb.twochat.native

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/** Android owns the microphone/camera lifetime while a call is connected. */
class CallService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); return START_NOT_STICKY }
    val callId = intent?.getStringExtra("callId") ?: return START_NOT_STICKY
    val name = intent.getStringExtra("callerName") ?: "TwoChat"
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Ongoing calls", NotificationManager.IMPORTANCE_LOW))
    val content = PendingIntent.getActivity(this, callId.hashCode(), Intent(this, CallActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val notification = NotificationCompat.Builder(this, CHANNEL).setContentTitle(name).setContentText("Call in progress").setSmallIcon(android.R.drawable.stat_sys_phone_call).setOngoing(true).setContentIntent(content).build()
    if (Build.VERSION.SDK_INT >= 34) startForeground(callId.hashCode(), notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)
    else startForeground(callId.hashCode(), notification)
    return START_STICKY
  }
  companion object {
    const val CHANNEL = "twochat-ongoing-calls"
    const val ACTION_STOP = "io.twodb.twochat.END_CALL"
    fun start(context: Context, callId: String, callerName: String) {
      context.startForegroundService(Intent(context, CallService::class.java).putExtra("callId", callId).putExtra("callerName", callerName))
    }
    fun stop(context: Context, callId: String) {
      context.startService(Intent(context, CallService::class.java).setAction(ACTION_STOP).putExtra("callId", callId))
    }
  }
}

