package io.twodb.engage

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/** Notifications for captured messages. The default SMS app's own notifications are muted by the user. */
object Notifier {
    private const val CHANNEL = "sms"

    /** Same rule as the server (`detectOtp` in the Engage plugin): a 4–8 digit code near a verification word. */
    private val keyword = Regex("\\b(otp|code|verification|verify|passcode|password|pin|2fa|one[- ]time)\\b", RegexOption.IGNORE_CASE)
    private val digits = Regex("(?:^|[^\\d])(?:G-)?(\\d{3}[- ]?\\d{3}|\\d{4,8})(?!\\d)")

    fun detectOtp(body: String): String? {
        if (!keyword.containsMatchIn(body)) return null
        return digits.find(body)?.groupValues?.get(1)?.replace(Regex("[- ]"), "")
    }

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Text messages", NotificationManager.IMPORTANCE_HIGH).apply { description = "Messages captured by Engage" })
    }

    fun notificationsAllowed(context: Context): Boolean =
        Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun show(context: Context, id: Long, sender: String, body: String) {
        if (!notificationsAllowed(context)) return
        ensureChannel(context)
        val code = detectOtp(body)
        val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val builder = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(if (code != null) "$sender · code $code" else sender)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setContentIntent(open)
            .setAutoCancel(true)
        if (code != null) {
            val copy = PendingIntent.getBroadcast(
                context, id.toInt(), Intent(context, CopyCodeReceiver::class.java).putExtra("code", code).putExtra("nid", id.toInt()), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            builder.addAction(0, "Copy code", copy)
        }
        context.getSystemService(NotificationManager::class.java).notify(id.toInt(), builder.build())
    }
}

/** The "Copy code" notification action. */
class CopyCodeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val code = intent.getStringExtra("code") ?: return
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Code", code))
        context.getSystemService(NotificationManager::class.java).cancel(intent.getIntExtra("nid", 0))
    }
}
