package io.twodb.cord

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person as Sender
import androidx.core.content.LocusIdCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.createBitmap
import androidx.core.graphics.drawable.IconCompat
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import java.nio.ByteBuffer

private const val CHANNEL = "messages"
/** Notifications of messages. What they say is decided in Rust, with the rules of the server; here they are only drawn. */
class Notifier(private val context: Context) {
    private val line = Mutex()
    private val drawn = HashMap<String, News>()

    fun channels() = Notices.channel(context, CHANNEL, "Messages", "Messages of your chats. Each chat can be changed on its own.", NotificationManager.IMPORTANCE_HIGH)

    /** Shows what is new and hides what is not new any more. [looking] is the place on the screen. */
    suspend fun update(w: WorkspaceBridge, looking: Place? = null) = line.withLock {
        val news: List<News> = KitJson.decodeFromJsonElement(w.call("cord.device.news", buildJsonObject { put("chat", looking?.chat); put("thread", looking?.thread) }))
        val shown = Notices.shown(context)
        val due = news.associateBy { tag(w.home.id, Place(it.chat, it.thread)) }
        for (t in shown) if (t.startsWith(w.home.id) && t !in due) Notices.hide(context, t)
        for ((t, n) in due) {
            // Not fresh and not there: the user has wiped it away. The same once more would only cut the sound of the first one short.
            val same = n.copy(fresh = false, silent = false)
            if (n.fresh || t in shown && drawn[t] != same) { Notices.show(context, t, draw(w, t, n)); drawn[t] = same }
        }
        drawn.keys.removeAll { it.startsWith(w.home.id) && it !in due }
        val told = news.filter { it.fresh }.groupBy { it.chat }.mapValues { (_, all) -> JsonPrimitive(all.maxOf { it.number }) }
        // Also if none may be shown: after allowing it, nobody wants all of the last weeks.
        if (told.isNotEmpty()) w.call("cord.device.told", buildJsonObject { put("chats", JsonObject(told)) })
    }
    /** Android keeps a notification that was answered until it was changed once. */
    fun answered(home: String, place: Place) {
        val t = tag(home, place)
        if (t !in Notices.shown(context)) return
        Notices.show(context, t, NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_message).setContentTitle("Sent").setSilent(true).setTimeoutAfter(1000).build())
        Notices.hide(context, t)
    }
    /** All of a workspace that is gone. */
    fun forget(home: String) {
        for (t in Notices.shown(context)) if (t.startsWith(home)) Notices.hide(context, t)
        val old = ShortcutManagerCompat.getDynamicShortcuts(context).map { it.id }.filter { it.startsWith(home) }
        if (old.isNotEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(context, old)
    }

    private suspend fun draw(w: WorkspaceBridge, tag: String, n: News): android.app.Notification {
        val place = Place(n.chat, n.thread)
        val route = Route.Talk(place)
        val open = PendingIntent.getActivity(context, tag.hashCode(), openIntent(context, w.home.id, route), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_message).setContentIntent(open).setAutoCancel(true).setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setColor(if (dark()) DarkLook.ionDeep.toInt() else LightLook.ionDeep.toInt()).setWhen(n.lines.last().at).setShowWhen(true).setOnlyAlertOnce(!n.fresh).setSilent(n.silent || !n.fresh).setNumber(n.lines.size)
            // On a locked phone, as the user has set it there.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_message).setContentTitle("Cord").setContentText("New messages").build())
        if (!n.open) return b.setContentTitle(n.title).setContentText(n.lines.last().text).build()

        val faces = HashMap<String, IconCompat?>()
        suspend fun face(id: String): IconCompat? = if (id in faces) faces[id] else faceOf(w, id).also { faces[id] = it }
        val style = NotificationCompat.MessagingStyle(Sender.Builder().setName("You").setKey(w.home.user).build()).setGroupConversation(n.group)
        if (n.group) style.setConversationTitle(n.title)
        for (l in n.lines) style.addMessage(l.text, l.at, Sender.Builder().setName(l.name).setKey(l.sender).setIcon(face(l.sender)).build())
        shortcut(w, n, if (n.group) null else face(n.lines.last().sender))?.let { b.setShortcutInfo(it) }
        // The system writes the answer into it, so it must be allowed to change.
        val send = PendingIntent.getBroadcast(context, tag.hashCode(), answer(w.home.id, place, n.number, "reply"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
        val read = PendingIntent.getBroadcast(context, tag.hashCode() + 1, answer(w.home.id, place, n.number, "read"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return b.setStyle(style)
            .addAction(NotificationCompat.Action.Builder(0, "Reply", send).addRemoteInput(androidx.core.app.RemoteInput.Builder(REPLY).setLabel("Reply").build()).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setAllowGeneratedReplies(true).setShowsUserInterface(false).build())
            .addAction(NotificationCompat.Action.Builder(0, "Mark as read", read).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).build())
            .build()
    }
    private fun dark() = context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK == android.content.res.Configuration.UI_MODE_NIGHT_YES
    private fun answer(home: String, p: Place, number: Long, what: String) = Intent(context, AnswerReceiver::class.java).setAction(what).putExtra("home", home).putExtra("chat", p.chat).putExtra("thread", p.thread).putExtra("number", number)

    /** Makes it a conversation, with its own settings in Android, and an aim for sharing. */
    private fun shortcut(w: WorkspaceBridge, n: News, face: IconCompat?): ShortcutInfoCompat? = try {
        val id = tag(w.home.id, Place(n.chat))
        val icon = face ?: IconCompat.createWithAdaptiveBitmap(initialsPicture(n.title, 1.5f))
        ShortcutInfoCompat.Builder(context, id).setShortLabel(n.title.ifBlank { "Chat" }.take(40)).setLongLived(true).setLocusId(LocusIdCompat(id)).setIcon(icon)
            .setIntent(openIntent(context, w.home.id, Route.Talk(Place(n.chat)))).setCategories(setOf("io.twodb.cord.SHARE")).setPerson(Sender.Builder().setName(n.title).setKey(n.chat).build()).build().also { ShortcutManagerCompat.pushDynamicShortcut(context, it) }
    } catch (e: RuntimeException) { Log.i(LOG, "no shortcut: $e"); null }

    /** The picture if it is there soon, otherwise the first letters. */
    private suspend fun faceOf(w: WorkspaceBridge, id: String): IconCompat? {
        val people = try { KitJson.decodeFromJsonElement<Overview>(w.call("cord.start", JsonObject(emptyMap()))).people } catch (e: BridgeException) { Log.i(LOG, "$e"); return null }
        val p = people.firstOrNull { it.id == id } ?: return null
        val at = p.at
        val b = if (at == null) null else withTimeoutOrNull(3000) { try { w.openFile(at.table, listOf(at.key), at.file, "small").use { it.readAll(10L shl 20) }?.let { Pictures.decode(ByteBuffer.wrap(it), 192) } } catch (e: BridgeException) { Log.i(LOG, "no face: $e"); null } }
        return IconCompat.createWithAdaptiveBitmap(if (b != null) padded(b) else initialsPicture(p.name, 1.5f))
    }

    companion object {
        const val REPLY = "text"
        fun tag(home: String, p: Place) = "$home ${p.key}"
        fun openIntent(context: Context, home: String, r: Route): Intent = Intent(context, MainActivity::class.java).setAction("open").setData(android.net.Uri.fromParts("cord", "$home${r.path}", null)).putExtra("home", home).putExtra("path", r.path)
        /** Launchers cut the outer part of such a picture away. */
        private fun padded(b: Bitmap): Bitmap = createBitmap(324, 324).also { out ->
            val soft = if (b.config == Bitmap.Config.HARDWARE) b.copy(Bitmap.Config.ARGB_8888, false) else b
            android.graphics.Canvas(out).apply { drawColor(android.graphics.Color.WHITE); drawBitmap(soft, null, android.graphics.Rect(54, 54, 270, 270), android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)) }
        }
        private fun initialsPicture(name: String, @Suppress("SameParameterValue") part: Float): Bitmap = createBitmap(324, 324).also { out ->
            android.graphics.Canvas(out).apply {
                drawColor(LightLook.ion.toInt())
                val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = LightLook.ink.toInt(); textSize = 162 / part; textAlign = android.graphics.Paint.Align.CENTER; isFakeBoldText = true }
                drawText(initials(name), 162f, 162f - (paint.ascent() + paint.descent()) / 2, paint)
            }
        }
        private fun androidx.compose.ui.graphics.Color.toInt() = android.graphics.Color.argb(alpha, red, green, blue)
    }
}

/** An answer in the notification, or "Mark as read". The app does not have to be open. */
class AnswerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as CordApp
        val home = intent.getStringExtra("home") ?: return
        val place = Place(intent.getStringExtra("chat") ?: return, intent.getStringExtra("thread"))
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Notifier.REPLY)?.toString()?.trim().orEmpty()
        val pending = goAsync()
        app.kit.scope.launch { try { app.answered(home, place, intent.getLongExtra("number", 0), text.takeIf { intent.action == "reply" }.orEmpty()) } finally { pending.finish() } }
    }
}
