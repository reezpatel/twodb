package io.twodb.cord

import android.app.Notification
import android.app.NotificationManager
import android.app.RemoteInput
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = TestCord::class)
class NotifierTest {
    private val app: TestCord = ApplicationProvider.getApplicationContext()
    private val f = FakeCord()
    private val chat = f.chat(title = "Garden")
    private val shown get() = app.getSystemService(NotificationManager::class.java).activeNotifications.associate { it.tag to it.notification }
    private val tag = Notifier.tag(f.home.id, Place(chat))
    private fun news(number: Long = 5, fresh: Boolean = true, text: String = "Hi", thread: String? = null, silent: Boolean = false, open: Boolean = true) =
        News(chat, thread, "Garden", true, fresh, silent, open = open, lines = listOf(NewsLine(BEN, "Ben Cho", "first", NOON), NewsLine(BEN, "Ben Cho", text, NOON)), number = number)
    private fun update(looking: Place? = null) = runBlocking { app.notifier.update(f, looking) }

    @Before fun allow() { shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS); app.bridge.all += f; WorkManagerTestInitHelper.initializeTestWorkManager(app) }

    private fun silent(n: Notification) = n.groupAlertBehavior == Notification.GROUP_ALERT_SUMMARY && n.group != null
    @Test fun quietHours() {
        f.news = listOf(news(silent = true)); update()
        assertTrue(silent(shown[tag]!!))
        // Both have been shown, so all of the chat up to the newest one is told.
        f.news = listOf(news(9, thread = BEN), news(7)); update()
        assertEquals("""{"chats":{"$chat":9}}""", f.of("cord.device.told").last().toString())
        f.news = listOf(news(10), news(12, thread = BEN)); update()
        assertEquals("""{"chats":{"$chat":12}}""", f.of("cord.device.told").last().toString())
    }
    @Test fun aConversation() {
        f.news = listOf(news())
        update()
        val n = shown[tag]!!
        val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n)!!
        assertEquals(listOf("first", "Hi"), style.messages.map { it.text })
        assertEquals("Garden" to true, style.conversationTitle to style.isGroupConversation)
        assertEquals(tag, n.shortcutId)
        assertEquals("on a locked phone, nobody reads who has written", "New messages", n.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals(Notification.VISIBILITY_PRIVATE to false, n.visibility to silent(n))
        assertEquals(listOf("Reply", "Mark as read"), n.actions.map { it.title })
        val to = shadowOf(n.contentIntent).savedIntent
        assertEquals(Wish.Open(f.home.id, Route.Talk(Place(chat))), wishOf(to, app.packageName) { false })
        assertEquals("""{"chats":{"$chat":5}}""", f.of("cord.device.told").single().toString())
    }
    @Test fun oldNewsMakeNoSoundAndWhatIsReadGoesAway() {
        f.news = listOf(news()); update()
        assertEquals("it was told", false, f.news[0].fresh)
        val told = f.of("cord.device.told").size
        val before = shown[tag]!!.actions[0]
        update()
        assertSame("not drawn again", before, shown[tag]!!.actions[0])
        assertEquals(told, f.of("cord.device.told").size)
        // One that is there already changes without a sound.
        f.news = listOf(news(fresh = false, text = "changed")); update()
        assertTrue(shown[tag]!!.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
        assertEquals("without a sound", true, silent(shown[tag]!!))
        assertEquals("changed", NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown[tag]!!)!!.messages.last().text)
        // The user wipes it away: it stays away until something new comes.
        Notices.hide(app, tag); update(); assertEquals(0, shown.size)
        f.news = listOf(news(fresh = false, text = "edited")); update(); assertEquals(0, shown.size)
        f.news = listOf(news(6)); update(); assertEquals(1, shown.size)
        f.news = emptyList(); update(); assertEquals(0, shown.size)
    }
    @Test fun threadsAndOtherWorkspacesAreOnTheirOwn() {
        f.news = listOf(news(), news(thread = BEN)); update()
        assertEquals(setOf(tag, Notifier.tag(f.home.id, Place(chat, BEN))), shown.keys)
        val other = FakeCord("home-2").apply { this.news = listOf(News("c", title = "Cleo", group = false, fresh = true, silent = false, lines = listOf(NewsLine(CLEO, "Cleo", "x", NOON)), number = 1)) }
        runBlocking { app.notifier.update(other) }
        assertEquals(3, shown.size)
        f.news = emptyList(); update()
        assertEquals("those of the other one stay", setOf("home-2 c"), shown.keys)
        app.notifier.forget("home-2"); assertEquals(0, shown.size)
    }
    @Test fun whatIsHiddenAndWhatIsLookedAt() {
        f.news = listOf(news(open = false, text = "New message")); update(Place(chat, BEN))
        assertNull("neither names nor buttons", shown[tag]!!.actions)
        assertEquals(chat to BEN, f.of("cord.device.news").last().let { of(it, "chat") to of(it, "thread") })
    }
    @Test fun ifNoneAreAllowedNothingIsKeptForLater() {
        shadowOf(app.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(false)
        f.news = listOf(news()); update()
        assertEquals(0 to 1, shown.size to f.of("cord.device.told").size)
    }
    @Test fun answeringFromTheNotification() {
        f.many(chat, 5); f.news = listOf(news()); update()
        fun press(n: Int, text: String?) {
            val i = shadowOf(shown[tag]!!.actions[n].actionIntent).savedIntent
            if (text != null) RemoteInput.addResultsToIntent(arrayOf(RemoteInput.Builder(Notifier.REPLY).build()), i, Bundle().apply { putCharSequence(Notifier.REPLY, text) })
            f.news = emptyList()
            app.sendBroadcast(i); shadowOf(android.os.Looper.getMainLooper()).idle()
            val end = System.currentTimeMillis() + 5000
            while (f.of("cord.device.news").size < 2 && System.currentTimeMillis() < end) { Thread.sleep(20); shadowOf(android.os.Looper.getMainLooper()).idle() }
        }
        press(0, " On my way ")
        assertEquals("On my way", f.messages.last().message.text)
        assertEquals("5", of(f.of("cord.message.read").last(), "number"))
        val end = System.currentTimeMillis() + 3000
        while (WorkManager.getInstance(app).getWorkInfosForUniqueWork("twodb-send").get().isEmpty() && System.currentTimeMillis() < end) Thread.sleep(20)
        assertEquals("it goes out although the app is closed", 1, WorkManager.getInstance(app).getWorkInfosForUniqueWork("twodb-send").get().size)
    }

    //== Recording
    private class Mic(var bytes: Int = 100) : Microphone {
        var stops = 0; var fails: Exception? = null; var loud = .5f
        override fun start(to: File) { fails?.let { throw it }; to.writeBytes(ByteArray(bytes)) }
        override fun level() = loud
        override fun stop() { stops++ }
    }
    private fun recorder(mic: Mic, work: suspend TestScope.(Recorder) -> Unit) = runTest { work(Recorder(mic, Files(app), backgroundScope) { testScheduler.currentTime }) }
    private val left get() = File(app.cacheDir, "sending").listFiles()!!.filter { it.isFile }.size
    @Test fun recording() {
        val mic = Mic()
        recorder(mic) { r ->
            assertTrue(r.start() && r.start())
            advanceTimeBy(2050)
            assertEquals(20, r.state.value!!.loudness.size)
            val v = r.finish()!!
            assertEquals(listOf<Any?>(2050L, "audio/mp4", 48, 1, null), listOf(v.millis, v.kind, v.preview.length, mic.stops, r.state.value))
            assertNull(r.finish()); File(v.path).delete()
        }
    }
    @Test fun recordingsThatAreNone() {
        val mic = Mic()
        recorder(mic) { r ->
            r.start(); advanceTimeBy(300); assertNull("too short", r.finish())
            r.start(); advanceTimeBy(3000); r.cancel(); assertNull(r.state.value)
            mic.bytes = 0; r.start(); advanceTimeBy(3000); assertNull("nothing in it", r.finish())
            mic.fails = IllegalStateException("another app has it"); assertFalse(r.start()); assertNull(r.state.value)
            assertEquals("nothing is left", 0, left)
        }
    }
    @Test fun aRecordingThatIsForgottenEnds() {
        val mic = Mic()
        recorder(mic) { r ->
            r.start(); advanceTimeBy(Recorder.LONGEST + 60_000)
            assertEquals(1, mic.stops)
            assertEquals("and can still be sent", Recorder.LONGEST, r.finish()!!.millis)
            assertEquals(1, mic.stops)
        }
    }

    //== Files of other apps
    private val files = Files(app)
    private fun offer(name: String, type: String?, bytes: ByteArray): Uri {
        val u = Uri.parse("content://other/${name.hashCode()}")
        val at = File(app.cacheDir, "other").apply { mkdirs() }.resolve("x${name.hashCode()}").apply { writeBytes(bytes) }
        org.robolectric.Robolectric.setupContentProvider(Other::class.java, "other")
        Other.all[u] = Triple(name, type, at)
        return u
    }
    private fun picture(w: Int, h: Int) = java.io.ByteArrayOutputStream().also { Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF3366CC.toInt()) }.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    private fun take(u: Uri, smaller: Boolean = false) = runBlocking { files.take(u, smaller) }
    private fun reason(u: Uri) = try { take(u); null } catch (e: NoFile) { e.reason }

    @Test fun takingFiles() {
        val a = take(offer("notes.txt", "text/plain", "hello".toByteArray()))
        assertEquals(listOf<Any?>("notes.txt", "text/plain", 5L, "hello"), listOf(a.name, a.kind, a.size, File(a.path).readText()))
        val p = take(offer("big.png", "image/png", picture(1200, 600)))
        assertEquals(listOf<Any?>(1200L, 600L, "image/png"), listOf(p.width, p.height, p.kind)); assertTrue(p.preview.length in 20..60)
        for (bad in listOf("../../x.txt", "a/b.txt", "\u0000x", " ", "..")) take(offer(bad, "text/plain", byteArrayOf(1))).let { assertFalse(bad, it.name.isBlank() || '/' in it.name || it.name.any(Char::isISOControl) || it.name == "..") }
        assertEquals(Files.TOO_LARGE, reason(offer("empty", "text/plain", ByteArray(0))))
        assertNotNull("own files", reason(Uri.fromFile(File(app.cacheDir, "own").apply { writeText("a key") })))
        assertNotNull(reason(Uri.parse("content://nobody/1")))
    }
    @Test fun aLongNameKeepsItsEnd() = assertEquals("a".repeat(196) + ".pdf", Files.plainName("a".repeat(300) + ".pdf"))
    @Test fun aFileThatIsTooLargeAndDoesNotSaySo() {
        val u = offer("film.bin", "x/y", byteArrayOf(1))
        java.io.RandomAccessFile(Other.all[u]!!.third, "rw").use { it.setLength(LARGEST + 1) }
        try {
            for (says in listOf(true, false)) { Other.saysSize = says; assertEquals(Files.TOO_LARGE, reason(u)) }
        } finally { Other.saysSize = true; Other.all[u]!!.third.delete() }
        assertEquals("nothing is left of it", 0, File(app.cacheDir, "sending").listFiles()!!.count { it.isFile && it.length() > 1_000_000 })
    }
    @Test fun picturesBecomeSmaller() {
        val p = take(offer("photo.png", "image/png", picture(4096, 2048)), true)
        assertEquals(listOf<Any?>(2048L, 1024L, "photo"), listOf(p.width, p.height, p.name.substringBefore('.')))
        assertEquals("it would not move any more", "image/gif", take(offer("a.gif", "image/gif", picture(20, 10)), true).kind)
        assertEquals("something that only says it is one", "application/x", take(offer("no.png", "application/x", byteArrayOf(1, 2)), true).kind)
        val no = take(offer("no.png", "image/png", byteArrayOf(1, 2)), true)
        assertEquals("is sent as a file", listOf<Any?>(2L, null, ""), listOf(no.size, no.width, no.preview))
        val face = runBlocking { files.face(offer("face.png", "image/png", picture(1000, 500))) }
        Pictures.decode(java.nio.ByteBuffer.wrap(File(face.path).readBytes()), 9999)!!.let { assertEquals(500 to 500, it.width to it.height) }
        try { runBlocking { files.face(offer("no", "image/png", byteArrayOf(1))) }; fail() } catch (e: NoFile) { assertEquals(Files.NO_PICTURE, e.reason) }
    }
    @Test fun whatIsLeftFromBeforeIsDeleted() {
        val a = take(offer("notes.txt", "text/plain", "hello".toByteArray()))
        val camera = File(app.cacheDir, "sending/camera").apply { mkdirs() }
        val (old, new) = File(camera, "old.jpg").apply { writeText("x"); setLastModified(1000) } to File(camera, "new.jpg").apply { writeText("x") }
        files.clean()
        assertEquals(listOf(false, false, true), listOf(File(a.path).exists(), old.exists(), new.exists()))
    }
    @Test fun savingAFile() {
        val a = Attachment("a", chat, "m", "f1", "x.bin", "x/y", 1)
        val out = java.io.ByteArrayOutputStream()
        val to = Uri.parse("content://place/1")
        shadowOf(app.contentResolver).registerOutputStream(to, out)
        val bytes = ByteArray(700_000) { it.toByte() }
        f.files["f1"] = bytes
        runBlocking { files.save(f, a, to) }
        assertArrayEquals(bytes, out.toByteArray())
        try { runBlocking { files.save(f, a.copy(file = "f2"), to) }; fail() } catch (e: BridgeException) { assertTrue(e.offline) }
    }
    @Test fun picturesInMemory() = runBlocking {
        val p = Pictures(f, CoroutineScope(Dispatchers.Default))
        f.files["f"] = picture(300, 100)
        val at = FileAt("cord__attachment", "a", "f")
        val all = List(5) { async { p.load(at, "small", 100) } }.awaitAll()
        assertEquals(100 to 33, all[0]!!.width to all[0]!!.height)
        assertEquals("asked for once", 1, f.opened.size)
        assertNotNull(p.known(at, "small", 100)); assertNull(p.known(at, "large", 100))
        assertNull(p.load(at.copy(file = "none"), "small", 100))
        f.files["bad"] = byteArrayOf(1, 2, 3); assertNull(p.load(at.copy(file = "bad"), "small", 100))
        p.forget(); assertNull(p.known(at, "small", 100))
    }
    @Test fun playersReadWhatRustDecrypts() {
        f.files["f"] = ByteArray(1000) { it.toByte() }
        val s = BridgeSource(runBlocking { f.openFile("t", listOf("k"), "f", "original") })
        val b = ByteArray(20)
        assertEquals(listOf<Any>(10, -1, 0, 1000L), listOf(s.readAt(990, b, 5, 15), s.readAt(1000, b, 0, 5), s.readAt(0, b, 0, 0), s.size))
        assertEquals(listOf<Byte>(0, 990.toByte(), 999.toByte(), 0), listOf(b[4], b[5], b[14], b[15]))
        try { BridgeSource(object : FileBridge { override val size = 1L; override val kind = ""; override fun read(at: Long, most: Int): ByteArray = throw io.twodb.kit.testing.unreachable; override fun close() {} }).readAt(0, b, 0, 1); fail() } catch (_: IOException) {}
    }
}

/** Another app that offers files. */
class Other : android.content.ContentProvider() {
    companion object { val all = HashMap<Uri, Triple<String, String?, File>>(); /** Not every app says it. */ var saysSize = true }
    override fun onCreate() = true
    override fun getType(uri: Uri) = all[uri]?.second
    override fun query(uri: Uri, projection: Array<String>?, s: String?, a: Array<String>?, o: String?) = all[uri]?.let { (name, _, file) -> android.database.MatrixCursor(projection).apply { addRow(projection!!.map { if (it == android.provider.OpenableColumns.SIZE) file.length().takeIf { saysSize } else name }) } }
    override fun openFile(uri: Uri, mode: String): android.os.ParcelFileDescriptor = android.os.ParcelFileDescriptor.open((all[uri] ?: throw java.io.FileNotFoundException()).third, android.os.ParcelFileDescriptor.MODE_READ_ONLY)
    override fun insert(uri: Uri, v: android.content.ContentValues?) = null
    override fun delete(uri: Uri, s: String?, a: Array<String>?) = 0
    override fun update(uri: Uri, v: android.content.ContentValues?, s: String?, a: Array<String>?) = 0
}
