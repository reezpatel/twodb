package io.twodb.engage

import android.app.Activity
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.provider.Telephony
import android.telephony.SmsManager
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import io.twodb.engage.sms.*
import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSmsManager
import org.robolectric.shadows.ShadowContentResolver
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(application = TestEngage::class)
class SmsTest {
    private val app: TestEngage = ApplicationProvider.getApplicationContext()
    private val f = FakeEngage()
    private val all get() = app.contentResolver
    private val shown get() = app.getSystemService(NotificationManager::class.java).activeNotifications.associate { it.tag to it.notification }
    private fun manager(sub: Int) = app.getSystemService(SmsManager::class.java).createForSubscriptionId(sub)
    private fun sent(sub: Int): List<ShadowSmsManager.TextMultipartParams> = listOfNotNull(shadowOf(manager(sub)).lastSentMultipartTextMessageParams)
    /** The app as it is after Android has ended it. */
    private fun again() = SmsWork(app) { app.bridge }
    private fun row(uri: String, column: String): List<String?> = all.query(Uri.parse(uri), arrayOf(column), null, null, "_id")!!.use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
    private fun old(number: String, body: String, at: Long, type: Int = 1, sub: Int = 1, read: Int = 1) = all.insert(Uri.parse("content://sms"), ContentValues().apply { put("address", number); put("body", body); put("date", at); put("type", type); put("sub_id", sub); put("read", read) })
    private fun wait(what: String, yes: () -> Boolean) { val end = System.currentTimeMillis() + 5000; while (!yes()) { if (System.currentTimeMillis() > end) fail("not reached: $what"); shadowOf(android.os.Looper.getMainLooper()).idle(); java.lang.Thread.sleep(10) } }
    private fun fire(p: PendingIntent, code: Int) { p.send(app, code, null); shadowOf(android.os.Looper.getMainLooper()).idle() }

    @Before fun phone() {
        Phone.messages(); Phone.contacts(); Phone.role(app); Phone.sims(app, 1, 2)
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS, android.Manifest.permission.BROADCAST_SMS)
        org.robolectric.shadows.ShadowLog.stream = System.out
        app.bridge.all += f
        Choices(app).run { smsHome = f.home.id; smsSpace = HOME_SPACE }
        app.sms.look()
    }

    //== Coming in
    private fun deliver(number: String, body: String, sub: Int = 1) {
        val pdu = pdu(number, body)
        app.sendBroadcast(Intent(Telephony.Sms.Intents.SMS_DELIVER_ACTION).setClass(app, SmsReceiver::class.java).putExtra("pdus", arrayOf<Any>(pdu)).putExtra("format", "3gpp").putExtra("subscription", sub))
        shadowOf(android.os.Looper.getMainLooper()).idle()
    }
    /** GSM 03.40, with the text as UCS-2. */
    private fun pdu(number: String, body: String): ByteArray {
        val digits = number.removePrefix("+"); val text = body.toByteArray(Charsets.UTF_16BE)
        return ByteArrayOutputStream().apply {
            write(0); write(0x04); write(digits.length); write(0x91)
            digits.padEnd((digits.length + 1) / 2 * 2, 'F').chunked(2).forEach { write(it.reversed().toInt(16)) }
            write(0); write(8); write(byteArrayOf(0x62, 0x21, 0x62, 0x01, 0, 0, 0)); write(text.size); write(text)
        }.toByteArray()
    }
    @Test fun aMessageComesIn() {
        deliver("+919876543210", "Your code is 482913", 2)
        wait("in Engage") { f.sms.isNotEmpty() && shown.isNotEmpty() }
        assertEquals(listOf("Your code is 482913"), row("content://sms/inbox", "body")); assertEquals(listOf("2"), row("content://sms", "sub_id"))
        val m = f.sms.single(); assertEquals("+919876543210" to "482913", m.number to m.code); assertEquals("SIM 2", f.start.lines.first { it.id == m.line_id }.sim)
        val n = shown.getValue("${f.home.id} sms ${m.thread_id}")
        assertEquals(listOf("Copy 482913", "Answer", "Mark as read"), n.actions.map { it.title.toString() })
        assertEquals("Your code is 482913", NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n)!!.messages.single().text.toString()); assertEquals("hidden when the phone is locked", "New message", n.publicVersion.extras.getCharSequence("android.text").toString())
        // Android gives it again, as the app ended before it could say that it has it.
        deliver("+919876543210", "Your code is 482913", 2); java.lang.Thread.sleep(200)
        assertEquals(1, row("content://sms", "_id").size); assertEquals(1, f.sms.size)
    }
    @Test fun withoutAWorkspaceNothingIsLost() {
        app.bridge.all.clear()
        deliver("+4917012345", "Hello"); wait("told") { shown.isNotEmpty() }
        assertEquals(listOf("Hello"), row("content://sms", "body")); assertEquals(setOf("- sms +4917012345"), shown.keys); assertTrue(f.sms.isEmpty())
        // Later, it goes over with the others.
        app.bridge.all += f
        runBlocking { again().run { takeAllOld(); assertEquals("new, so somebody hears of it", 1, takeNew().size) } }; assertEquals(listOf("Hello"), f.sms.map { it.body })
    }
    @Test fun ifEngageFailsTheUserStillKnows() {
        f.fails = { if (it == "engage.device.sms.take") wrong("server.broken") else null }
        deliver("+4917012345", "Hello"); wait("told") { shown.isNotEmpty() }
        assertEquals(listOf("Hello"), row("content://sms", "body"))
        f.fails = { null }; runBlocking { app.sms.takeNew() }; assertEquals(listOf("Hello"), f.sms.map { it.body })
    }
    @Test fun mutedAndSpamStayQuiet() {
        deliver("+4917012345", "One"); wait("one") { shown.isNotEmpty() }
        val t = f.texts.values.single(); app.notifier.forget(f.home.id)
        f.texts[t.id] = t.copy(muted = true); deliver("+4917012345", "Two"); wait("two") { f.sms.size == 2 }; java.lang.Thread.sleep(100); assertTrue(shown.isEmpty())
        f.texts[t.id] = t.copy(place = "spam"); deliver("+4917012345", "Three"); wait("three") { f.sms.size == 3 }; java.lang.Thread.sleep(100); assertTrue(shown.isEmpty())
    }

    //== Taking over
    @Test fun oldMessagesFromNewToOld() = runBlocking {
        for (i in 1..750) old("+49170$i", "m$i", 1000L * i, if (i % 3 == 0) 2 else 1, if (i % 2 == 0) 1 else 2)
        old("+49170", "a draft", 5, 3); old("", "from the phone itself", 6)
        // One that came later than its id says.
        old("+4999", "late", 1)
        val s = again()
        assertTrue(s.takeOld()); assertEquals(300, f.sms.size); assertTrue("the newest first", f.sms.all { it.body.drop(1).toInt() > 450 }); assertEquals(300 to 752, s.state.value.done to s.state.value.total)
        // The app ends, and goes on where it was.
        val t = again(); t.takeAllOld()
        assertEquals(751, f.sms.size); assertEquals(751, f.sms.map { it.body }.toSet().size); assertFalse(t.state.value.busy); assertTrue(f.sms.none { it.body == "a draft" })
        assertEquals(250, f.sms.count { it.direction == "out" }); assertEquals(2, f.start.lines.size)
        assertEquals("each only once", 751, f.of("engage.device.sms.take").sumOf { it.jsonObject.getValue("messages").jsonArray.size })
        val before = f.of("engage.device.sms.take").size; again().takeAllOld(); assertEquals("only once", before, f.of("engage.device.sms.take").size)
        // New ones go on their own way.
        old("+491", "new", 9_999_999); again().takeNew(); assertEquals("new", f.sms.last().body); assertEquals(752, f.sms.size)
    }
    @Test fun aMessageThatEngageDoesNotTakeStopsNothing() = runBlocking {
        for (i in 1..5) old("+49170", "m$i", i.toLong())
        val real = f
        f.answers["engage.device.sms.take"] = { p -> if (p.toString().contains("\"m3\"")) throw wrong("engage.invalid") else { real.answers.remove("engage.device.sms.take").let { h -> real.answer("engage.device.sms.take", p).also { real.answers["engage.device.sms.take"] = h!! } } } }
        again().takeAllOld(); assertEquals(setOf("m1", "m2", "m4", "m5"), f.sms.map { it.body }.toSet())
        // Anything else is tried again later, with nothing lost.
        f.answers["engage.device.sms.take"] = { throw wrong("db.full", "No room.") }
        old("+49170", "m6", 6); try { again().takeNew(); fail() } catch (e: BridgeException) { assertEquals("db.full", e.code) }
        f.answers.clear(); again().takeNew(); assertTrue(f.sms.any { it.body == "m6" })
    }
    @Test fun signingInAgainMakesNoSecondLine() = runBlocking {
        old("+49170", "a", 1); again().run { takeNew(); takeAllOld() }
        val line = f.start.lines.map { it.id }
        val g = object : FakeWorkspace("home-2", ME) { override val home = f.home.copy(id = "home-2"); override fun answer(method: String, params: kotlinx.serialization.json.JsonElement) = f.also { it.calls += calls.last() }.answer(method, params) }
        app.bridge.all.clear(); app.bridge.all += g; Choices(app).smsHome = "home-2"
        old("+49170", "b", 2); again().run { takeNew(); takeAllOld() }
        assertEquals(line, f.start.lines.map { it.id }); assertEquals(listOf("a", "b"), f.sms.map { it.body }.sorted())
    }
    @Test fun withoutTheRoleNothingIsTouched() = runBlocking {
        old("+49170", "a", 1); val s = again(); s.takeNew(); Phone.role(app, false); old("+49170", "b", 2); s.takeAllOld(); s.takeNew(); s.sendWaiting()
        assertTrue(f.sms.isEmpty()); try { s.send(Ids.new(), null, listOf("+49170"), "x"); fail() } catch (e: BridgeException) { assertEquals("sms.no_role", e.code) }; assertEquals(2, row("content://sms", "_id").size)
    }
    @Test fun beforeTheFirstSyncNothingIsTaken() = runBlocking { f.state.value = SyncState(); old("+49170", "a", 1); again().run { takeAllOld(); assertTrue(takeNew().isEmpty()) }; assertTrue(f.sms.isEmpty()) }

    //== Sending
    private fun line(s: SmsWork, sub: Int) = f.start.lines.first { s.simOf(f, it.id) == sub }.id
    @Test fun sendingWithTheRightSim() = runBlocking {
        val s = app.sms; s.takeNew()
        val id = Ids.new(); val thread = s.send(id, line(s, 2), listOf("+49170"), "Hello")
        assertEquals("+49170" to "Hello", sent(2).single().run { destinationAddress to parts.joinToString("") }); assertTrue(sent(1).isEmpty())
        val m = f.sms.single(); assertEquals(listOf(id, thread, "sending"), listOf(m.id, m.thread_id, m.state)); assertEquals("in the outbox of the phone", listOf("4"), row("content://sms", "type"))
        // The same again does nothing.
        shadowOf(manager(2)).clearLastSentMultipartTextMessageParams(); assertNull(s.send(id, line(s, 2), listOf("+49170"), "Hello")); assertTrue(sent(2).isEmpty()); assertEquals(1, row("content://sms", "_id").size)
        assertTrue("the own one is not taken over again", s.takeNew().isEmpty()); assertEquals(1, f.sms.size)
    }
    @Test fun neverTwice() = runBlocking {
        // Without a workspace, only the phone knows that it was sent; e.g. Android gives the answer of a notification again.
        app.bridge.all.clear(); val id = Ids.new(); app.sms.send(id, null, listOf("+49170"), "Hello"); again().send(id, null, listOf("+49170"), "Hello"); assertEquals(1, row("content://sms", "_id").size)
        // Engage gives a message a second time, with the same time: it was not sure whether the phone has got it.
        app.bridge.all += f; val s = app.sms; s.takeNew(); s.send(Ids.new(), line(s, 1), listOf("+49171"), "Once"); val m = f.sms.single { it.body == "Once" }; val n = row("content://sms", "_id").size
        f.answers["engage.device.sms.waiting"] = { row(listOf(m)) }; shadowOf(manager(1)).clearLastSentMultipartTextMessageParams(); s.sendWaiting(); assertTrue(sent(1).isEmpty()); assertEquals(n, row("content://sms", "_id").size)
    }
    /** The phone has one row for each person, Engage one for all. */
    @Test fun toSeveralIsOneMessage() = runBlocking {
        val s = app.sms; s.takeNew(); s.send(Ids.new(), line(s, 1), listOf("+49170", "+49171"), "Hello")
        assertEquals(listOf("+49170", "+49171"), row("content://sms", "address")); assertTrue(s.takeNew().isEmpty()); assertTrue("also after a restart", again().takeNew().isEmpty()); assertEquals(1, f.sms.size)
        // One of them did not get it: the user has to know.
        val m = f.sms.single(); fun of(n: Int) = Uri.fromParts("engage-sms", "${m.id}/${m.at}/$n/0", null)
        s.result(SmsWork.SENT, of(0), SmsManager.RESULT_ERROR_GENERIC_FAILURE, null); assertEquals("sending", f.sms.single().state); s.result(SmsWork.SENT, of(1), Activity.RESULT_OK, null); assertEquals("failed", f.sms.single().state); assertEquals(listOf("5", "2"), row("content://sms", "type"))
    }
    @Test fun reports() = runBlocking {
        val s = app.sms; s.takeNew(); s.send(Ids.new(), line(s, 1), listOf("+49170"), "x".repeat(400))
        val p = sent(1).single(); assertEquals(3, p.parts.size)
        fire(p.sentIntents[0], Activity.RESULT_OK); fire(p.sentIntents[1], Activity.RESULT_OK); java.lang.Thread.sleep(150); assertEquals("not all parts yet", "sending", f.sms.single().state)
        fire(p.sentIntents[2], Activity.RESULT_OK); wait("sent") { f.sms.single().state == "sent" }; assertEquals(listOf("2"), row("content://sms", "type"))
        for (d in p.deliveryIntents) fire(d, Activity.RESULT_OK); wait("delivered") { f.sms.single().state == "delivered" }; assertEquals(listOf("0"), row("content://sms", "status"))
        assertEquals("only what is new", listOf("sent", "delivered"), f.of("engage.device.sms.report").map { it.toString().substringAfter("\"state\":\"").substringBefore('"') })
    }
    @Test fun whatWentWrong() = runBlocking {
        val s = app.sms; s.takeNew(); s.send(Ids.new(), line(s, 1), listOf("+49170"), "x".repeat(200)); val p = sent(1).single()
        f.fails = { if (it == "engage.device.sms.report") wrong("db.busy") else null }
        fire(p.sentIntents[0], Activity.RESULT_OK); fire(p.sentIntents[1], SmsManager.RESULT_ERROR_NO_SERVICE); wait("failed in the phone") { row("content://sms", "type") == listOf("5") }; java.lang.Thread.sleep(100)
        assertEquals("sending", f.sms.single().state)
        // What Engage could not hear then, it hears later, also after the app has ended.
        f.fails = { null }; again().sendWaiting(); assertEquals("failed" to "The phone has no connection to its network.", f.sms.single().run { state to problem })
    }
    /** Here, already dividing the text throws. */
    @Test fun withoutASimTheTextIsKept() = runBlocking {
        app.sms.takeNew(); Phone.sims(app); assertNotNull(app.sms.send(Ids.new(), null, listOf("+49170"), "x")); assertEquals(listOf("x"), row("content://sms", "body")); assertEquals(1, f.sms.size)
    }
    @Test fun afterACrashNothingIsSentTwice() = runBlocking {
        val s = app.sms; s.takeNew(); val l = line(s, 1); s.send(Ids.new(), l, listOf("+49170"), "Hello"); assertEquals(1, f.of("engage.device.sms.start").size)
        shadowOf(manager(1)).clearLastSentMultipartTextMessageParams()
        val t = again(); t.sendWaiting(); assertTrue(sent(1).isEmpty()); assertEquals("the client is told of the new start", 2, f.of("engage.device.sms.start").size); assertEquals("not left as being sent", listOf("5"), row("content://sms", "type"))
        t.sendWaiting(); assertEquals("once for each start", 2, f.of("engage.device.sms.start").size)
    }
    @Test fun writtenOnTheWeb() = runBlocking {
        val s = app.sms; s.takeNew(); f.text("+49170", "From the web", line(s, 2), true, state = "queued"); f.text("+49171", "For another phone", "01MAJ0THER000000000000000A", true, state = "queued")
        s.sendWaiting(); assertEquals("From the web", sent(2).single().parts.joinToString("")); assertTrue(sent(1).isEmpty()); assertEquals(listOf("sending", "queued"), f.sms.map { it.state })
        shadowOf(manager(2)).clearLastSentMultipartTextMessageParams(); s.sendWaiting(); assertTrue(sent(2).isEmpty())
    }
    @Test fun aLineOfAnotherPhone() = runBlocking {
        val other = SmsLine("01MAJ0THER000000000000000A", ME, "d", "Pixel", "SIM", "", "#123456", 0); f.put(f.start.copy(lines = listOf(other))); val s = app.sms; s.takeNew()
        s.send(Ids.new(), other.id, listOf("+49170"), "x"); assertEquals("queued", f.sms.single().state); assertTrue(sent(1).isEmpty() && sent(2).isEmpty())
    }
    @Test fun answeringACallWithoutAWorkspace() {
        app.bridge.all.clear()
        Robolectric.buildService(AnswerService::class.java, Intent("android.intent.action.RESPOND_VIA_MESSAGE", Uri.parse("smsto:+49170")).putExtra(Intent.EXTRA_TEXT, "I call back")).create().startCommand(0, 1)
        wait("in the phone") { row("content://sms", "body") == listOf("I call back") }
        Robolectric.buildService(AnswerService::class.java, Intent("else", Uri.parse("smsto:+49170")).putExtra(Intent.EXTRA_TEXT, "No")).create().startCommand(0, 1); java.lang.Thread.sleep(100); assertEquals(1, row("content://sms", "body").size)
    }
    @Test fun answeringFromTheNotification() {
        deliver("+919876543210", "Lunch?"); wait("shown") { shown.isNotEmpty() }
        val (tag, n) = shown.entries.single(); val a = n.actions.first { it.title == "Answer" }
        val i = Intent(shadowOf(a.actionIntent).savedIntent); android.app.RemoteInput.addResultsToIntent(a.remoteInputs, i, android.os.Bundle().apply { putCharSequence(ActReceiver.TEXT, " Yes ") })
        app.sendBroadcast(i); shadowOf(android.os.Looper.getMainLooper()).idle()
        wait("answered") { f.sms.size == 2 && tag !in shown }; assertEquals("Yes" to "+919876543210", f.sms.last().run { body to number }); assertFalse(f.texts.values.single().unread); assertEquals(listOf("1", "1"), row("content://sms", "read"))
    }

    //== MMS
    @Test fun writingTheFormat() {
        val part = File(app.cacheDir, "picture").apply { writeBytes(byteArrayOf(9, 8, 7)) }
        val pdu = MmsSend(Ids.new(), 1767200000123, listOf("+49170", "+49171"), "Grüße", listOf(MmsPart(part.path, "image/jpeg"))).pdu()
        val m = Mms1.message(pdu)
        assertEquals(listOf("+49170", "+49171"), m.to)
        assertEquals("Grüße", m.parts.mapNotNull { it.text }.single())
        assertEquals("image/jpeg", m.parts[1].kind)
        assertArrayEquals(byteArrayOf(9, 8, 7), m.parts[1].data)
        assertThrows(IllegalArgumentException::class.java) { MmsSend(Ids.new(), 1, listOf("+49170"), "", listOf(MmsPart(part.path, "application/pdf"))) }
    }
    @Test fun sendingMms() = runBlocking {
        val s = app.sms; s.takeNew()
        val file = File(app.cacheDir, "picture").apply { writeBytes(byteArrayOf(9, 8, 7)) }
        file.writeBytes(byteArrayOf(9, 8, 7))
        ShadowContentResolver.registerProviderInternal("test", FakeAttachment().also { it.attachInfo(app, android.content.pm.ProviderInfo().apply { authority = "test"; packageName = app.packageName }) })
        val uri = Uri.parse("content://test/picture")
        val thread = s.sendMms(Ids.new(), line(s, 2), listOf("+49170"), "Look", listOf(uri))
        assertNotNull(thread)
        val p = shadowOf(manager(2)).lastSentMultimediaMessageParams
        val m = Mms1.message(app.contentResolver.openInputStream(p.contentUri)!!.readBytes())
        assertEquals(listOf("+49170", "Look"), listOf(m.to.single(), m.parts.mapNotNull { it.text }.single()))
        assertEquals("sending", f.sms.single().state)
        fire(p.sentIntent!!, Activity.RESULT_OK)
        wait("MMS result") { f.sms.single().state == "sent" }
        shadowOf(manager(2)).clearLastSentMultimediaMessageParams()
        assertNull("the same handoff is never sent again", s.sendMms(f.sms.single().id, line(s, 2), listOf("+49170"), "Look", listOf(uri)))
        assertNull(shadowOf(manager(2)).lastSentMultimediaMessageParams)
    }

    private fun mms(from: String = "+49170/TYPE=PLMN", to: List<String> = listOf("+919000000011/TYPE=PLMN"), status: Int? = null): ByteArray = ByteArrayOutputStream().apply {
        fun text(name: Int, t: String) { write(name); write(t.toByteArray()); write(0) }
        write(0x8C); write(0x84); text(0x98, "T1"); write(0x8D); write(0x92); write(0x85); write(4); write(byteArrayOf(0x69, 0x4F, 0, 0))
        write(0x89); write(from.length + 2); write(0x80); write(from.toByteArray()); write(0); for (t in to) text(0x97, t); text(0x96, "Look"); status?.let { write(0x99); write(it) }
        write(0x84); write(0xA3); write(2)
        val txt = "Grüße".toByteArray(); write(4); write(txt.size); write(byteArrayOf(3, 0x83.toByte(), 0x81.toByte(), 0xEA.toByte())); write(txt)
        val img = byteArrayOf(9, 8, 7); write(1); write(img.size); write(0x9E); write(img)
    }.toByteArray()
    private val notice = ByteArrayOutputStream().apply { fun text(n: Int, t: String) { write(n); write(t.toByteArray()); write(0) }; write(0x8C); write(0x82); text(0x98, "T1"); write(0x8D); write(0x92); write(0x89); write(8); write(0x80); write("+49170".toByteArray()); write(0); write(0x8E); write(2); write(byteArrayOf(1, 0)); text(0x83, "http://mms.example/1") }.toByteArray()
    @Test fun readingTheFormat() {
        assertEquals(Mms1.Notice("T1", "http://mms.example/1", "+49170", null, 256), Mms1.notice(notice))
        val m = Mms1.message(mms()); assertEquals(listOf("+49170", listOf("+919000000011"), "Look", 0x694F0000L, null), listOf(m.from, m.to, m.subject, m.date, m.refused)); assertEquals(listOf("text/plain" to "Grüße", "image/jpeg" to null), m.parts.map { it.kind to it.text }); assertArrayEquals(byteArrayOf(9, 8, 7), m.parts[1].data)
        assertNotNull(Mms1.message(mms(status = 0xE2)).refused); assertNull(Mms1.message(mms(status = 0x80)).refused); assertNull("about something else", Mms1.notice(byteArrayOf(0x8C.toByte(), 0x86.toByte())))
        // Anything can come in: it is refused, and nothing else happens.
        val dice = java.util.Random(7)
        for (base in listOf(notice, mms())) { for (n in base.indices) try { Mms1.notice(base.copyOf(n)); Mms1.message(base.copyOf(n)) } catch (_: Mms1.Broken) {}; repeat(5000) { val b = base.clone(); repeat(1 + dice.nextInt(4)) { b[dice.nextInt(b.size)] = dice.nextInt().toByte() }; try { Mms1.notice(b) } catch (_: Mms1.Broken) {}; try { Mms1.message(b) } catch (_: Mms1.Broken) {} } }
    }
    @Test fun anMmsIsFetched() = runBlocking {
        val s = app.sms; val x = s.announced(notice, 1)!!
        assertEquals("saved before it is there", listOf("130"), row("content://mms", "m_type")); assertEquals("announced twice", x.row, s.announced(notice, 1)!!.row); assertEquals(1, row("content://mms", "_id").size)
        assertFalse("no connection", s.fetched(x.row, SmsManager.MMS_ERROR_IO_ERROR)); assertEquals(1, row("content://mms", "_id").size); assertTrue(s.takeNew().isEmpty())
        again().fetchAgain(); File(app.cacheDir, "mms/in-${x.row}").writeBytes(mms())
        // The part with the picture is written through the provider.
        File(app.cacheDir, "part-2").writeBytes(ByteArray(0))
        assertTrue(s.fetched(x.row, Activity.RESULT_OK)); assertEquals("the announcement is gone", listOf("132"), row("content://mms", "m_type")); assertArrayEquals(byteArrayOf(9, 8, 7), File(app.cacheDir, "part-2").readBytes())
        val m = s.takeNew().single().sms; assertEquals("+49170" to "Look\nGrüße", m.number to m.body); assertEquals("image/jpeg", f.smsFiles.single().kind); assertFalse("once", s.fetched(x.row, Activity.RESULT_OK))
    }
    @Test fun anMmsToSeveral() = runBlocking {
        val s = app.sms; old("+49170", "before", System.currentTimeMillis()); val x = s.announced(notice, 1)!!; File(app.cacheDir, "part-2").writeBytes(ByteArray(0)); File(app.cacheDir, "mms/in-${x.row}").writeBytes(mms(to = listOf("+919000000011", "+49171"))); assertTrue(s.fetched(x.row, Activity.RESULT_OK)); s.takeNew()
        assertEquals("+49170,+919000000011,+49171", f.sms.last().number)
    }

    @Test fun readAndDeletedInThePhoneToo() = runBlocking {
        old("+91 98765 43210", "a", 5, read = 0); old("+919876543210", "b", 50, read = 0); old("BANK", "c", 5, read = 0)
        app.sms.phone.read(listOf("+919876543210"), 10); assertEquals(listOf("1", "0", "0"), row("content://sms", "read"))
        old("+49170", "a", 5, 2); app.sms.phone.delete(true, 5, "a"); assertEquals(listOf("b", "c", "a"), row("content://sms", "body")); app.sms.phone.delete(false, 5, "a"); assertEquals(2, row("content://sms", "body").size)
    }
    /** The role gives everything but the numbers of the SIMs. The SIMs are still there without them. */
    @Test fun withoutTheNumbersOfTheSims() {
        shadowOf(app as android.app.Application).denyPermissions(android.Manifest.permission.READ_PHONE_NUMBERS); assertEquals(listOf(1, 2), app.sms.sims().map { it.sub })
        assertEquals(listOf("SIM 1", "SIM 2"), app.sms.sims().map { it.name })
    }
}
