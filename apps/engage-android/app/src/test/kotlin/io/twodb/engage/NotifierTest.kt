package io.twodb.engage

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager

@RunWith(RobolectricTestRunner::class)
@Config(application = TestEngage::class)
class NotifierTest {
    private val app: TestEngage = ApplicationProvider.getApplicationContext()
    private val f = FakeEngage()
    private val shown get() = app.getSystemService(NotificationManager::class.java).activeNotifications.associate { it.tag to it.notification }
    private fun title(n: Notification) = n.extras.getCharSequence("android.title").toString()
    private fun text(n: Notification) = n.extras.getCharSequence("android.text").toString()
    private fun mail(id: String, thread: String, from: String = "Ben", subject: String = "Lunch") = NewMail(id, thread, MAIL_ACCOUNT, from, "$from@x.com", subject, "At noon?", System.currentTimeMillis())
    private fun update(looking: String? = null, quiet: Boolean = false) = runBlocking { app.notifier.update(f, looking, quiet) }
    private fun wait(what: String, yes: () -> Boolean) { val end = System.currentTimeMillis() + 5000; while (!yes()) { if (System.currentTimeMillis() > end) fail("not reached: $what"); shadowOf(android.os.Looper.getMainLooper()).idle(); java.lang.Thread.sleep(10) } }
    @Before fun phone() { shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS); app.bridge.all += f; WorkManagerTestInitHelper.initializeTestWorkManager(app); Phone.messages() }

    @Test fun newMail() {
        val (a, b) = Ids.new() to Ids.new(); f.news = News(listOf(mail("1", a), mail("2", a, "Cleo", ""), mail("3", b)))
        update()
        assertEquals(setOf("home-1 mail $a", "home-1 mail $b", "home-1 mails"), shown.keys); assertEquals("Ben, Cleo" to "No subject", shown.getValue("home-1 mail $a").let { title(it) to text(it) }); assertEquals("New mail", text(shown.getValue("home-1 mail $a").publicVersion))
        assertEquals("[\"1\",\"2\",\"3\"]", f.asked("engage.device.told")["mails"].toString())
        // Asked about what is shown; read elsewhere, it goes.
        f.news = News(gone = listOf(a)); update(); assertTrue(f.asked("engage.device.news")["mail"].toString().contains(a)); assertEquals(setOf("home-1 mail $b"), shown.keys)
        // What is open on the screen is not told, and neither is the list that is looked at.
        f.news = News(listOf(mail("4", b), mail("5", a))); update(b); assertEquals(setOf("home-1 mail $a"), shown.keys); app.notifier.forget("home-1"); f.news = News(listOf(mail("6", b))); update(quiet = true); assertTrue(shown.isEmpty()); assertTrue(f.news.fresh.isEmpty())
    }
    @Test fun theButtonsOfAMail() {
        val t = f.mail("Lunch").thread.id; f.news = News(listOf(mail("1", t))); update()
        val n = shown.getValue("home-1 mail $t"); assertEquals(listOf("Archive", "Mark as read"), n.actions.map { it.title })
        n.actions[0].actionIntent.send(); wait("archived") { f.threads.getValue(t).info.thread.place == "archive" }; assertFalse(f.threads.getValue(t).info.unread); assertTrue(shown.isEmpty())
        val open = shadowOf(n.contentIntent).savedIntent; assertEquals(Wish.Open("home-1", Route.Conversation(t)), wishOf(open, app.packageName) { false })
    }
    @Test fun aCodeIsCopiedAsASecret() {
        runBlocking { app.notifier.sms("home-1", "t", "BANK", "BANK", "Your code is 123456", 5, "123456", false) }
        val n = shown.values.single(); assertEquals(listOf("Copy 123456", "Mark as read"), n.actions.map { it.title }); n.actions[0].actionIntent.send(); shadowOf(android.os.Looper.getMainLooper()).idle()
        val clip = app.getSystemService(ClipboardManager::class.java).primaryClip!!; assertEquals("123456", clip.getItemAt(0).text); assertTrue(clip.description.extras.getBoolean("android.content.extra.IS_SENSITIVE")); assertFalse("the text of the message does not show the code twice", n.publicVersion.extras.toString().contains("123456"))
        runBlocking { app.notifier.sms("home-1", "t", "BANK", "BANK", "Second", 6, null, false); app.notifier.sms("home-1", "t", "BANK", "BANK", "Second", 6, null, false) }
        assertEquals(listOf("Your code is 123456", "Second"), androidx.core.app.NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown.values.single())!!.messages.map { it.text.toString() })
    }
    @Test fun withoutPermissionNothingFails() { shadowOf(app.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(false); f.news = News(listOf(mail("1", "t"))); update(); assertTrue(shown.isEmpty()); assertEquals("not all of them later", 1, f.of("engage.device.told").size) }

    //== Reminders
    private var now = System.currentTimeMillis() / 60_000 * 60_000
    private val alarms get() = shadowOf(app.getSystemService(AlarmManager::class.java))
    private val r get() = Reminders(app, app.notifier) { now }
    private fun event(title: String, at: Long, starts: Long = at + 10 * MINUTE, whole: Boolean = false) = Reminder(Event(title.lowercase(), CALENDAR, title = title, starts_at = starts, ends_at = starts + if (whole) DAY else HOUR, all_day = whole), starts, at)
    private fun refresh() = runBlocking { r.refresh(f) }
    @Test fun remindersAreExactIfAllowed() {
        ShadowAlarmManager.setCanScheduleExactAlarms(true); f.reminders = listOf(event("Later", now + 2 * HOUR), event("Lunch", now + HOUR)); refresh()
        assertEquals(now + HOUR, alarms.peekNextScheduledAlarm()!!.triggerAtMs); assertEquals("only one alarm", 1, alarms.scheduledAlarms.size); assertEquals(0L, alarms.peekNextScheduledAlarm()!!.windowLengthMs)
        ShadowAlarmManager.setCanScheduleExactAlarms(false); refresh(); assertEquals(now + HOUR, alarms.peekNextScheduledAlarm()!!.triggerAtMs); assertNotEquals("not exact", 0L, alarms.peekNextScheduledAlarm()!!.windowLengthMs)
        f.reminders = emptyList(); refresh(); assertEquals("it looks again after a while", now + 7 * DAY, alarms.peekNextScheduledAlarm()!!.triggerAtMs)
    }
    @Test fun eachReminderOnce() {
        f.reminders = listOf(event("Lunch", now + HOUR), event("Dinner", now + 5 * HOUR), event("Trip", now + HOUR, utcMidnight(), true)); refresh()
        now += HOUR; r.due(); assertEquals(setOf("Lunch", "Trip"), shown.values.map(::title).toSet()); assertEquals(now + 4 * HOUR, alarms.peekNextScheduledAlarm()!!.triggerAtMs)
        app.notifier.forget("home-1"); r.due(); assertTrue("not again", shown.isEmpty())
        // After a time without power, what is over is no news.
        now += 10 * HOUR; r.due(); assertTrue(shown.isEmpty()); assertTrue(r.of("home-1").isEmpty())
    }
    private fun utcMidnight() = (now / DAY + 1) * DAY
    /** What is due in the moment of a refresh is not lost, as the client only gives those that come after it. */
    @Test fun dueWhileItIsRefreshed() { f.reminders = listOf(event("Lunch", now + MINUTE)); refresh(); now += MINUTE; refresh(); assertEquals(1, r.of("home-1").size); r.due(); assertEquals("Lunch", title(shown.values.single())); assertTrue(text(shown.values.single()).contains(Regex("\\d:\\d\\d"))) }
    /** Asking for the next one takes it away. */
    private fun noAlarms() { while (alarms.nextScheduledAlarm != null) Unit }
    @Test fun afterARestart() {
        f.reminders = listOf(event("Lunch", System.currentTimeMillis() + HOUR)); refresh(); val at = alarms.peekNextScheduledAlarm()!!.triggerAtMs
        for (what in listOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)) {
            noAlarms(); app.sendBroadcast(Intent(what).setClass(app, ReminderReceiver::class.java)); wait(what) { alarms.peekNextScheduledAlarm()?.triggerAtMs == at }
        }
        noAlarms(); app.sendBroadcast(Intent("else").setClass(app, ReminderReceiver::class.java)); java.lang.Thread.sleep(100); shadowOf(android.os.Looper.getMainLooper()).idle(); assertNull(alarms.peekNextScheduledAlarm())
        // Also if the database cannot be opened.
        app.bridge.fail = wrong("db.broken"); app.sendBroadcast(Intent(Intent.ACTION_BOOT_COMPLETED).setClass(app, ReminderReceiver::class.java)); wait("without the database") { alarms.peekNextScheduledAlarm()?.triggerAtMs == at }
    }
    @Test fun signedOut() { f.reminders = listOf(event("Lunch", now + HOUR)); refresh(); r.forget("home-1"); assertTrue(r.of("home-1").isEmpty()); now += HOUR; r.due(); assertTrue(shown.isEmpty()) }
    @Test fun anEventOpensItsDay() { f.reminders = listOf(event("Trip", now + HOUR, 40_000 * DAY, true)); refresh(); now += HOUR; r.due(); val i = shadowOf(shown.values.single().contentIntent).savedIntent; assertEquals(Route.Days(View.Day, java.time.LocalDate.ofEpochDay(40_000)), (wishOf(i, app.packageName) { false } as Wish.Open).route) }
}
