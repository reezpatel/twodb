package io.twodb.engage

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.text.format.DateFormat
import android.util.Log
import androidx.core.content.edit
import io.twodb.engage.sms.work
import io.twodb.kit.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.time.ZoneId

/** Reminders of events. The next ones of each workspace are kept outside of the database, so they come also if that cannot be opened. */
class Reminders(private val context: Context, private val notifier: Notifier, private val clock: () -> Long = System::currentTimeMillis) {
    @Serializable data class Next(val event: String, val title: String, val at: Long, val starts: Long, val ends: Long, val whole: Boolean, val zone: String? = null)
    private val kept = context.getSharedPreferences("reminders", Context.MODE_PRIVATE)
    private val alarms get() = context.getSystemService(AlarmManager::class.java)

    fun of(home: String): List<Next> = kept.getString(home, null)?.let { try { KitJson.decodeFromString<List<Next>>(it) } catch (_: IllegalArgumentException) { null } }.orEmpty()
    private fun put(home: String, all: List<Next>) = kept.edit(commit = true) { if (all.isEmpty()) remove(home) else putString(home, KitJson.encodeToString(all)) }

    /** After a change of events, and when the last one has come. */
    suspend fun refresh(w: WorkspaceBridge) {
        // Before the first sync, those from before are better than none.
        val zone = ZoneId.systemDefault().id
        val now = clock()
        val all: List<Reminder> = KitJson.decodeFromJsonElement(w.call("engage.device.reminders", buildJsonObject { put("after", now); put("count", MOST); put("zone", zone) }))
        val shown = KitJson.decodeFromJsonElement<Overview>(w.callIn("engage.start", JsonObject(emptyMap()), emptyList())).preference?.time_zone
        synchronized(this) {
            // What is due in this moment is not lost.
            put(w.home.id, of(w.home.id).filter { it.at <= now } + all.map { r -> Next(r.event.id, r.event.title, r.at, r.starts_at, r.starts_at + (r.event.ends_at - r.event.starts_at), r.event.all_day, shown) })
        }
        plan()
    }
    /** Says what is due, and sets the next alarm. */
    @Synchronized
    fun due() {
        val now = clock()
        for (home in kept.all.keys) {
            val (come, later) = of(home).partition { it.at <= now }
            if (come.isEmpty()) continue
            // First, so that a crash does not say it again and again.
            put(home, later)
            // After a long time without power, what is over is no news.
            for (n in come) if (maxOf(n.ends, n.starts + 15 * MINUTE) > now) notifier.event(home, n.event, n.title, shown(n, now), n.starts, if (n.whole) utcDay(n.starts) else dayAt(n.starts, zoneOf(n.zone)), n.ends, now)
        }
        plan()
    }
    private fun shown(n: Next, now: Long): String {
        val s = Shows(zoneOf(n.zone), context.resources.configuration.locales[0], DateFormat.is24HourFormat(context))
        return if (n.whole) s.day(utcDay(n.starts), now) else if (s.day(n.starts) == s.day(now)) s.time(n.starts) else s.full(n.starts)
    }
    /** One alarm for the first one. Without any, it looks once a week, as only 60 days are looked at. */
    fun plan() {
        val now = clock()
        val first = kept.all.keys.flatMap(::of).minOfOrNull { it.at }
        val back = PendingIntent.getBroadcast(context, 0, Intent(context, ReminderReceiver::class.java).setAction(DUE), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val at = maxOf(minOf(first ?: Long.MAX_VALUE, now + 7 * DAY), now + 500)
        try {
            if (at == first && exact(context)) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, back) else if (first == null || at < first) alarms.set(AlarmManager.RTC, at, back) else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, back)
        // The permission can be taken away in between.
        } catch (e: SecurityException) { Log.i(LOG, "$e"); alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, back) }
    }
    fun forget(home: String) { synchronized(this) { put(home, emptyList()) }; plan() }

    companion object {
        const val DUE = "due"
        private const val MOST = 20
        fun exact(context: Context) = Build.VERSION.SDK_INT < 31 || context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()
    }
}

/** An alarm, or something after which Android has forgotten the alarms: a restart, an update, another time. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action !in ACTIONS) return
        work(context) { app ->
            // Works without the database.
            app.reminders.due()
            val b = app.kit.bridge()
            for (h in b.homes()) app.reminders.refresh(b.workspace(h.id))
        }
    }
    private companion object {
        val ACTIONS = setOf(Reminders.DUE, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)
    }
}
