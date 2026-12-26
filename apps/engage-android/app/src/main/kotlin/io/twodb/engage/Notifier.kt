package io.twodb.engage

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PersistableBundle
import androidx.core.app.NotificationCompat
import androidx.core.app.Person as Sender
import io.twodb.engage.sms.work
import io.twodb.kit.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*

private const val MAIL = "mail"
private const val SMS = "sms"
private const val EVENTS = "events"

/** Everything that this app says without being on the screen. */
class Notifier(private val context: Context) {
    private val line = Mutex()

    fun channels() {
        Notices.channel(context, SMS, "SMS", "Messages to the number of this phone.", NotificationManager.IMPORTANCE_HIGH)
        Notices.channel(context, MAIL, "New mail", "As it is set for each account in the settings of Engage.")
        Notices.channel(context, EVENTS, "Events", "When an event begins, as it is set in the calendar.", NotificationManager.IMPORTANCE_HIGH)
    }
    private fun base(channel: String, hidden: String) = NotificationCompat.Builder(context, channel).setSmallIcon(R.drawable.ic_mail).setAutoCancel(true).setColor(if (dark()) DarkLook.ionDeep.argb() else LightLook.ionDeep.argb()).setShowWhen(true)
        // On a locked phone, as the user has set it there.
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(NotificationCompat.Builder(context, channel).setSmallIcon(R.drawable.ic_mail).setContentTitle("Engage").setContentText(hidden).build())
    private fun dark() = context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK == android.content.res.Configuration.UI_MODE_NIGHT_YES
    private fun androidx.compose.ui.graphics.Color.argb() = android.graphics.Color.argb(alpha, red, green, blue)
    private fun open(tag: String, home: String?, r: Route) = PendingIntent.getActivity(context, tag.hashCode(), openIntent(context, home, r), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    private fun act(tag: String, what: String, change: Boolean = false, more: Intent.() -> Unit): PendingIntent =
        // The system writes an answer into it, so that one must be allowed to change.
        PendingIntent.getBroadcast(context, 0, Intent(context, ActReceiver::class.java).setAction(what).setData(android.net.Uri.fromParts("engage-act", "$what $tag", null)).putExtra("tag", tag).apply(more), PendingIntent.FLAG_UPDATE_CURRENT or if (change) (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0) else PendingIntent.FLAG_IMMUTABLE)

    //== Mail
    /** Shows new mail and hides what is not new any more. With [quiet], the user sees the list right now. */
    suspend fun update(w: WorkspaceBridge, looking: String? = null, quiet: Boolean = false) = line.withLock {
        val home = w.home.id
        val shown = Notices.shown(context)
        fun those(kind: String) = shown.filter { it.startsWith("$home $kind ") }.map { it.substringAfterLast(' ') }
        val news: News = KitJson.decodeFromJsonElement(w.call("engage.device.news", buildJsonObject { put("mail", js(those(MAIL))); put("sms", js(those(SMS))) }))
        for (id in news.gone) { Notices.hide(context, "$home $MAIL $id"); Notices.hide(context, "$home $SMS $id") }
        if (looking != null) { Notices.hide(context, "$home $MAIL $looking"); Notices.hide(context, "$home $SMS $looking") }
        for ((thread, mails) in news.fresh.groupBy { it.thread }) if (!quiet && thread != looking) Notices.show(context, "$home $MAIL $thread", mail(home, thread, mails))
        // Also if none may be shown: after allowing it, nobody wants all of the last day.
        if (news.fresh.isNotEmpty()) w.call("engage.device.told", buildJsonObject { put("mails", js(news.fresh.map { it.id })) })
        summary(home)
    }
    private fun mail(home: String, thread: String, all: List<NewMail>): android.app.Notification {
        val (tag, last) = "$home $MAIL $thread" to all.last()
        val text = last.subject.ifBlank { "No subject" }
        return base(MAIL, "New mail").setContentIntent(open(tag, home, Route.Conversation(thread))).setCategory(NotificationCompat.CATEGORY_EMAIL).setContentTitle(all.map { it.from }.distinct().joinToString(", ")).setContentText(text).setWhen(last.at)
            .setStyle(NotificationCompat.BigTextStyle().bigText(listOf(text, last.snippet).filter { it.isNotBlank() }.joinToString("\n"))).setNumber(all.size).setGroup("$home $MAIL").setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .addAction(0, "Archive", act(tag, ActReceiver.ARCHIVE) { putExtra("home", home); putExtra("thread", thread) })
            .addAction(NotificationCompat.Action.Builder(0, "Mark as read", act(tag, ActReceiver.READ) { putExtra("home", home); putExtra("thread", thread) }).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).build())
            .build()
    }
    /** Android shows several mails as one group, which needs its own notification. */
    private fun summary(home: String) {
        val n = Notices.shown(context).count { it.startsWith("$home $MAIL ") }
        val tag = "$home mails"
        if (n < 2) Notices.hide(context, tag) else Notices.show(context, tag, base(MAIL, "New mail").setContentIntent(open(tag, home, Route.Mail())).setContentTitle("New mail").setContentText("$n conversations").setGroup("$home $MAIL").setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN).setSilent(true).build())
    }

    //== SMS
    /** [thread] is that in Engage; without a workspace, the number stands for it. */
    suspend fun sms(home: String?, thread: String?, number: String, name: String, body: String, at: Long, code: String?, answer: Boolean, line: String? = null, numbers: List<String> = listOf(number)) = this.line.withLock {
        val tag = if (home != null && thread != null) "$home $SMS $thread" else "- $SMS $number"
        val old = context.getSystemService(NotificationManager::class.java).activeNotifications.firstOrNull { it.tag == tag }?.notification?.let(NotificationCompat.MessagingStyle::extractMessagingStyleFromNotification)
        val style = NotificationCompat.MessagingStyle(Sender.Builder().setName("You").build())
        for (m in old?.messages.orEmpty().takeLast(6)) if (m.timestamp != at || m.text != body) style.addMessage(m)
        style.addMessage(body.ifBlank { "Picture or file" }, at, Sender.Builder().setName(name).setKey(number).build())
        if (numbers.size > 1) style.setGroupConversation(true).setConversationTitle(name)
        val route = if (home != null && thread != null) Route.SmsTalk(thread) else Route.SmsList()
        val b = base(SMS, "New message").setContentIntent(open(tag, home, route)).setCategory(NotificationCompat.CATEGORY_MESSAGE).setStyle(style).setWhen(at)
        if (code != null) b.addAction(0, "Copy $code", act(tag, ActReceiver.COPY) { putExtra("code", code) })
        if (answer) b.addAction(
            NotificationCompat.Action.Builder(0, "Answer", act(tag, ActReceiver.ANSWER, true) { putExtra("home", home); putExtra("thread", thread); putExtra("line", line); putExtra("numbers", numbers.toTypedArray()); putExtra("id", Ids.new()) })
                .addRemoteInput(androidx.core.app.RemoteInput.Builder(ActReceiver.TEXT).setLabel("Answer").build()).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setAllowGeneratedReplies(true).setShowsUserInterface(false).build(),
        )
        if (home != null && thread != null) b.addAction(NotificationCompat.Action.Builder(0, "Mark as read", act(tag, ActReceiver.READ) { putExtra("home", home); putExtra("thread", thread); putExtra("sms", true); putExtra("numbers", numbers.toTypedArray()) }).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).build())
        Notices.show(context, tag, b.build())
    }
    fun mmsWaits() = Notices.show(context, "mms", base(SMS, "New message").setContentTitle("A picture message could not be fetched").setContentText("Engage tries it again with the next sync. Mobile data has to be on.").setSilent(true).build())
    fun notSent(who: String, why: String) = Notices.show(context, "not sent $who", base(SMS, "A message was not sent").setContentIntent(open("not sent", null, Route.SmsList())).setContentTitle("The message to $who was not sent").setContentText(why).build())

    //== Events
    fun event(home: String, id: String, title: String, whenShown: String, startsAt: Long, day: java.time.LocalDate, ends: Long, now: Long = System.currentTimeMillis()) {
        val tag = "$home $EVENTS $id/$startsAt"
        val b = base(EVENTS, "An event begins").setContentIntent(open(tag, home, Route.Days(View.Day, day))).setCategory(NotificationCompat.CATEGORY_EVENT).setContentTitle(title.ifBlank { "Without a title" }).setContentText(whenShown).setWhen(startsAt)
        Notices.show(context, tag, b.setTimeoutAfter((ends - now).coerceAtLeast(15 * MINUTE)).build())
    }

    fun hide(tag: String) = Notices.hide(context, tag)
    /** Android keeps a notification that was answered until it was changed once. */
    fun answered(tag: String) {
        if (tag !in Notices.shown(context)) return
        Notices.show(context, tag, NotificationCompat.Builder(context, SMS).setSmallIcon(R.drawable.ic_mail).setContentTitle("Sent").setSilent(true).setTimeoutAfter(1000).build())
        Notices.hide(context, tag)
    }
    /** All of a workspace that is gone. */
    fun forget(home: String) { for (t in Notices.shown(context)) if (t.startsWith("$home ")) Notices.hide(context, t) }

    companion object {
        fun openIntent(context: Context, home: String?, r: Route): Intent = Intent(context, MainActivity::class.java).setAction("open").setData(android.net.Uri.fromParts("engage", "$home${r.path}", null)).putExtra("home", home).putExtra("path", r.path)
        /** So that the keyboard and other devices do not show it. */
        fun copySecret(context: Context, text: String) = context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("code", text).apply {
            description.extras = PersistableBundle().apply { putBoolean(if (Build.VERSION.SDK_INT >= 33) ClipDescription.EXTRA_IS_SENSITIVE else "android.content.extra.IS_SENSITIVE", true) }
        })
    }
}

/** The buttons of the notifications. The app does not have to be open. */
class ActReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val tag = intent.getStringExtra("tag") ?: return
        val (home, thread) = intent.getStringExtra("home") to intent.getStringExtra("thread")
        val numbers = intent.getStringArrayExtra("numbers").orEmpty().toList()
        when (intent.action) {
            COPY -> Notifier.copySecret(context, intent.getStringExtra("code") ?: return)
            ANSWER -> {
                val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString()?.trim().orEmpty()
                val id = intent.getStringExtra("id") ?: return
                work(context) { app ->
                    if (text.isEmpty()) { app.notifier.answered(tag); return@work }
                    try { app.sms.send(id, intent.getStringExtra("line"), numbers, text); if (home != null && thread != null) app.readSms(home, thread, numbers); app.notifier.answered(tag) } catch (e: BridgeException) { app.notifier.answered(tag); app.notifier.notSent(numbers.joinToString(", "), e.reason) }
                    Background.send(app)
                }
            }
            READ, ARCHIVE -> work(context) { app ->
                app.notifier.hide(tag)
                if (home == null || thread == null) return@work
                if (intent.getBooleanExtra("sms", false)) app.readSms(home, thread, numbers)
                else app.kit.bridge().workspace(home).call("engage.thread.change", requests(listOf(ThreadInfo(Thread(thread)) to if (intent.action == READ) Patch(read = true) else Patch(place = "archive", read = true))).single())
                Background.send(app)
            }
        }
    }
    companion object { const val COPY = "copy"; const val ANSWER = "answer"; const val READ = "read"; const val ARCHIVE = "archive"; const val TEXT = "text" }
}
