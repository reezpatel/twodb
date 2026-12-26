package io.twodb.kit

import android.app.Application
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import androidx.work.*
import androidx.work.testing.*
import io.twodb.kit.testing.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.ZoneId
import java.util.Locale
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** An app that does background work. */
class TestApp : Application(), HasKit {
    val bridge = FakeBridge()
    var open: suspend () -> AppBridge = { bridge }
    override val kit by lazy { Kit(this, KitApp("Test", "twodb-test://signed-in", { open() }), CoroutineScope(Dispatchers.Unconfined)) }
    val synced = mutableListOf<String>()
    override suspend fun synced(w: WorkspaceBridge) { synced += w.home.id }
}

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = TestApp::class)
class PartsTest {
    private val app: TestApp = ApplicationProvider.getApplicationContext()

    //== Secrets
    private class Key : PhoneKey {
        var key: SecretKey? = null
        var fails = 0
        override fun find(): SecretKey? { if (fails > 0) { fails--; throw java.security.ProviderException("Keystore operation failed") }; return key }
        override fun make() = KeyGenerator.getInstance("AES").run { init(256); generateKey() }.also { key = it }
    }
    private val kept = app.getSharedPreferences("secrets", Context.MODE_PRIVATE)
    private fun notNow(work: () -> Unit) = try { work(); fail("it worked") } catch (_: NotNow) {}

    @Test fun secretsAreKeptAndNotReadable() {
        val s = KeystoreSecrets(kept, Key())
        assertNull(s.get("db one"))
        s.set("db one", "very secret 🗝"); s.set("db two", "other")
        assertEquals("very secret 🗝", s.get("db one"))
        assertFalse(kept.all.values.joinToString().contains("secret"))
        val first = kept.getString("db one", null)
        s.set("db one", "very secret 🗝")
        assertNotEquals("the same text twice looks different", first, kept.getString("db one", null))
        s.delete("db one"); s.delete("never there")
        assertEquals(null to "other", s.get("db one") to s.get("db two"))
    }
    /** Null deletes a database, so it is only said if the key is gone for good. */
    @Test fun aKeystoreThatFailsIsNotAMissingKey() {
        val key = Key()
        val s = KeystoreSecrets(kept, key)
        s.set("db", "x")
        key.fails = 1; assertEquals("x", s.get("db"))
        key.fails = 2; notNow { s.get("db") }
        assertEquals("x", s.get("db"))
        key.fails = 1; notNow { s.set("db", "y") }
        assertEquals("x", s.get("db"))
    }
    @Test fun whatCanNeverBeReadAgainIsNotThere() {
        val key = Key()
        val s = KeystoreSecrets(kept, key)
        s.set("a", "1"); s.set("b", "2")
        // One value in the place of another.
        kept.edit().putString("b", kept.getString("a", null)).commit()
        assertNull(s.get("b"))
        for (broken in listOf("", "%%%", "AAAA")) { kept.edit().putString("b", broken).commit(); assertNull(broken, s.get("b")) }
        key.key = null; assertNull(s.get("a"))
        key.make(); assertNull(s.get("a"))
        s.set("a", "3"); assertEquals("3", s.get("a"))
    }

    //== Work in the background
    private fun work(attempt: Int = 0) = runBlocking { TestListenableWorkerBuilder<SyncWorker>(app).setRunAttemptCount(attempt).build().doWork() }
    private val retry = ListenableWorker.Result.retry()
    private val success = ListenableWorker.Result.success()

    @Test fun syncInTheBackground() {
        val (one, two) = FakeWorkspace("one") to FakeWorkspace("two")
        assertEquals("nobody is signed in", success, work())
        app.bridge.all += listOf(one, two)
        assertEquals(success, work())
        assertEquals(listOf("one", "two") to listOf(1, 1), app.synced to listOf(one.syncs, two.syncs))
        one.finished = false
        assertEquals(retry, work())
        assertEquals("the other one is not left out", 2, two.syncs)
        assertEquals("not for ever", success, work(8))
        app.bridge.fail = wrong("secrets.not_now")
        assertEquals(retry, work())
        assertEquals(ListenableWorker.Result.failure(), work(8))
    }
    private fun waiting(name: String) = WorkManager.getInstance(app).getWorkInfosForUniqueWork(name).get().filter { !it.state.isFinished }
    @Test fun nothingIsRepeatedUnlessWanted() {
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        Background.send(app); Background.send(app)
        assertEquals(listOf(NetworkType.CONNECTED), waiting("twodb-send").map { it.constraints.requiredNetworkType })
        assertNull(waiting("twodb-send")[0].periodicityInfo)
        Background.news(app, 1_000_000); Background.news(app, 1_000_100)
        assertEquals("one for all that comes in a minute", 1, waiting("twodb-news").size)
        assertEquals(0, waiting("twodb-often").size)
        Background.often(app, true); Background.often(app, true)
        assertEquals(listOf(15 * 60_000L), waiting("twodb-often").map { it.periodicityInfo!!.repeatIntervalMillis })
        Background.often(app, false)
        assertEquals(0, waiting("twodb-often").size)
    }
    @Test fun atMostOnceAMinute() {
        val now = 1_798_000_000_000
        assertEquals(listOf(0L, 0L, 60_000L, 40_000L, 0L, 0L), listOf(0, now - 60_000, now, now - 20_000, now - 3_600_000, now + 3_600_000).map { Background.waitFor(it, now) })
    }
    @Test fun whatWaitsWhenLeavingIsSentLater() {
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        val w = FakeWorkspace("one")
        app.bridge.all += w
        runBlocking { app.kit.start() }
        app.kit.seen(); app.kit.left()
        assertEquals(0, waiting("twodb-send").size)
        for (left in listOf(SyncState(unsent = true), SyncState(files_waiting = 1))) {
            androidx.work.WorkManager.getInstance(app).cancelUniqueWork("twodb-send").result.get()
            val before = waiting("twodb-send").size
            w.state.value = left
            app.kit.seen(); app.kit.left()
            assertEquals("$left", before + 1, waiting("twodb-send").size)
        }
    }

    //== Push
    private class Service(val work: suspend () -> String) : PushProvider { override suspend fun address(context: Context, settings: JsonObject) = work() }
    private class Server(var has: Boolean = true) : PushServer {
        var told: String? = null
        override suspend fun settings(w: WorkspaceBridge) = if (has) JsonObject(emptyMap()) else null
        override suspend fun tell(w: WorkspaceBridge, address: String) { told = address }
    }
    @Test fun pushNeverStopsTheApp() = runTest {
        val w = FakeWorkspace()
        suspend fun state(p: PushProvider?, s: PushServer?) = Push(app, p, s).also { it.connect(w) }.state.value
        assertEquals(Push.State.NotThere, state(null, null))
        assertEquals(Push.State.NotThere, state(Service { "x" }, null))
        assertEquals(Push.State.NotThere, state(Service { throw Error("must not be asked") }, Server(false)))
        val s = Server()
        assertEquals(Push.State.On to "address", state(Service { "address" }, s) to s.told)
        for (e in listOf(IllegalStateException("x"), NoClassDefFoundError("com/google"), wrong("server.unreachable"))) assertEquals("$e", Push.State.Failed, state(Service { throw e }, Server()))
        assertEquals("one that never answers", Push.State.Failed, state(Service { awaitCancellation() }, Server()))
        Push(app).arrived()
    }

    //== Notifications
    private fun notice() = NotificationCompat.Builder(app, "c").setSmallIcon(android.R.drawable.ic_menu_add).setContentTitle("Hi").build()
    @Test fun notifications() {
        Notices.channel(app, "c", "Messages", "About", NotificationManager.IMPORTANCE_HIGH)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, app.getSystemService(NotificationManager::class.java).getNotificationChannel("c").importance)
        Notices.show(app, "one", notice()); Notices.show(app, "two", notice()); Notices.show(app, "two", notice())
        assertEquals(setOf("one", "two"), Notices.shown(app))
        Notices.hide(app, "one")
        assertEquals(setOf("two"), Notices.shown(app))
        assertEquals(android.Manifest.permission.POST_NOTIFICATIONS, Notices.toAsk(app))
        org.robolectric.Shadows.shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        assertNull(Notices.toAsk(app))
    }
    @Config(sdk = [29]) @Test fun oldPhonesAskNobody() = assertNull(Notices.toAsk(app))

    //== Times
    @Test fun times() {
        val at = 1_798_200_000_000 // 25 December 2026, 12:00 UTC
        val s = Shows(ZoneId.of("UTC"), Locale.UK)
        assertEquals(listOf("12:00", "12:00", "25 Dec", "26 Dec 2026"), listOf(s.time(at), s.short(at, at + 3_600_000), s.short(at, at + 86_400_000), s.short(at + 86_400_000, at + 20 * 86_400_000L)))
        assertEquals(listOf("Friday 25 December", "Friday 25 December 2026"), listOf(s.day(s.day(at), at), s.day(s.day(at), at + 20 * 86_400_000L)).map { it.replace(",", "") })
        assertEquals("the zone of the user counts", 26, Shows(ZoneId.of("Pacific/Auckland"), Locale.UK).day(at).dayOfMonth)
        assertTrue(Shows(ZoneId.of("UTC"), Locale.US, false).time(at + 3_600_000).startsWith("1:00"))
        assertEquals(ZoneId.of("Asia/Kolkata"), zoneOf("Asia/Kolkata"))
        for (bad in listOf(null, "", "Mars/North", "../x")) assertEquals(ZoneId.systemDefault(), zoneOf(bad))
    }

    //== What the user has to know
    @Test fun notes() {
        fun note(s: SyncState) = noteOf(s)?.text
        val off = Problem("server.unreachable", "x")
        assertNull(note(SyncState(last_sync = 1, unsent = true, refused = 1)))
        assertEquals("No connection. You see what is on this phone.", note(SyncState(problem = off)))
        for (s in listOf(SyncState(problem = off, unsent = true), SyncState(problem = off, files_waiting = 1))) assertEquals("No connection. What you wrote is sent as soon as there is one.", note(s))
        assertEquals("Loading the workspace: 1,234 entries…", note(SyncState(download = Download(true, 1, 1234))))
        assertNull("only the first time", note(SyncState(download = Download(false, 1, 1234))))
        assertTrue(note(SyncState(problem = off, days_left = 1))!!.endsWith("In 1 day, this copy is deleted."))
        assertEquals(true, noteOf(SyncState(problem = Problem("key.missing", "x"), days_left = 3))!!.signIn)
        assertEquals("Too new.", note(SyncState(problem = Problem("version", "Too new."))))
        assertTrue(note(SyncState(files_no_space = 2))!!.contains("2 files wait"))
    }

    //== Small things
    @Test fun files() {
        fun file(n: Int) = object : FileBridge {
            override val size = n.toLong()
            override val kind = "x"
            override fun read(at: Long, most: Int) = ByteArray(minOf(n - at.toInt(), most, 1000).coerceAtLeast(0)) { ((at + it) % 251).toByte() }
            override fun close() {}
        }
        for (n in listOf(0, 1, 1000, 2500)) assertArrayEquals(ByteArray(n) { (it % 251).toByte() }, file(n).readAll(2500))
        assertNull(file(2501).readAll(2500))
    }
    @Test fun workThatGoesOnWithoutWhoeverWaits() = runTest {
        var done = false
        val waits = launch { backgroundScope.finish { delay(1000); done = true } }
        runCurrent(); waits.cancel(); advanceTimeBy(1001)
        assertTrue(done)
        try { backgroundScope.finish { throw wrong("a") }; fail() } catch (e: BridgeException) { assertEquals("a", e.code) }
        val said = mutableListOf<String>()
        backgroundScope.launchCatching({ said += it.words }) { throw wrong("a", "No.") }.join()
        backgroundScope.launchCatching({ said += it.words }) { error("secret detail") }.join()
        assertEquals(listOf("No.", "Something went wrong."), said)
    }
}
