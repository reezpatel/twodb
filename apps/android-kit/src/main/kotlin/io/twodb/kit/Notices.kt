package io.twodb.kit

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/** What all notifications need. */
object Notices {
    /** Before Android 13, nobody is asked. */
    fun allowed(context: Context) = NotificationManagerCompat.from(context).areNotificationsEnabled()
    /** The permission to ask for, or null if there is none on this phone, or it is given already. */
    fun toAsk(context: Context): String? =
        if (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) null else Manifest.permission.POST_NOTIFICATIONS

    fun channel(context: Context, id: String, name: String, about: String, importance: Int = NotificationManager.IMPORTANCE_DEFAULT) {
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(id, name, importance).apply { description = about })
    }
    @SuppressLint("MissingPermission")
    fun show(context: Context, tag: String, n: Notification) { if (allowed(context)) NotificationManagerCompat.from(context).notify(tag, 1, n) }
    fun hide(context: Context, tag: String) = NotificationManagerCompat.from(context).cancel(tag, 1)
    /** The tags of what is shown now. */
    fun shown(context: Context): Set<String> = context.getSystemService(NotificationManager::class.java).activeNotifications.mapNotNull { it.tag }.toSet()
    fun settings(context: Context): Intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
}
