package io.twodb.engage

import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream

/** What stays when a screen is left: lists, changes and drafts. */
@RunWith(RobolectricTestRunner::class)
@Config(application = TestEngage::class)
class StoreTest {
    private val app: TestEngage = ApplicationProvider.getApplicationContext()
    private val f = FakeEngage()
    private val c by lazy { EngageSession(app, app.kit, f).also { x -> x.start(); runBlocking { withTimeout(5000) { x.store.known.first { it.ready } } } } }
    private val said = java.util.concurrent.CopyOnWriteArrayList<Said>()
    private fun listen() { c.scope.launch { c.said.collect { said += it } }; java.lang.Thread.sleep(50) }
    @After fun end() = c.end()
    private fun until(what: String, yes: () -> Boolean) { val end = System.currentTimeMillis() + 5000; while (!yes()) { if (System.currentTimeMillis() > end) fail("not reached: $what"); java.lang.Thread.sleep(5) } }

    @Test fun changesReachTheScreens() {
        val before = c.store.version(Area.Mail).value; val other = c.store.version(Area.Contacts).value; f.mail("Hi"); until("told") { c.store.version(Area.Mail).value > before && c.store.known.value.start.unreadMail() == 1 }; assertEquals(other, c.store.version(Area.Contacts).value)
        f.waiting += Refused(1, "event", "Lunch", "x", "y", 1); f.state.value = SyncState(last_sync = 1, refused = 1); until("refused") { c.store.refused.value.size == 1 }; c.store.dismiss(1); until("read") { c.store.refused.value.isEmpty() }
    }
    @Test fun aListKeepsItsLength() = runBlocking {
        val all = MutableList(300) { "m$it" }
        val p = Pages(c.scope, { x: String -> x }) { after, count -> val from = after?.toInt() ?: 0; all.drop(from).take(count) to (from + count).takeIf { it < all.size }?.toString() }
        p.reload(); assertEquals(50, p.state.value.all.size); p.more(); until("more") { p.state.value.all.size == 100 }; p.more(); until("more") { p.state.value.all.size == 150 }
        all.add(0, "new"); p.reload(); assertTrue(p.state.value.all.size >= 150); assertEquals("new", p.state.value.all[0]); assertEquals(p.state.value.all.size, p.state.value.all.toSet().size); assertEquals(all.take(p.state.value.all.size), p.state.value.all)
        while (p.state.value.next != null) { val n = p.state.value.all.size; p.more(); until("rest") { p.state.value.all.size > n } }; assertEquals(all, p.state.value.all)
        val bad = Pages(c.scope, { x: String -> x }) { _, _ -> throw wrong("x", "No.") }; bad.reload(); assertEquals("No." to false, bad.state.value.run { error to loading })
    }
    @Test fun undoNeverWinsAgainstTheChange() {
        listen(); val t = f.mail("Hi", unread = false); f.takes = 100; c.archive(listOf(t)); until("said") { said.isNotEmpty() }; assertEquals("Conversation archived", said[0].text); assertEquals("archive", f.threads.getValue(t.thread.id).info.thread.place)
        said[0].action!!.second(); until("back") { f.threads.getValue(t.thread.id).info.thread.place == "inbox" }
        f.fails = { wrong("x", "Not now.") }; c.trash(listOf(t)); until("said") { said.size == 2 }; assertEquals(Said("Not now."), said[1])
    }
    @Test fun oneSpace() = runBlocking {
        c; f.chosen = listOf("a", "b"); f.answers["m"] = { JsonPrimitive(1) }; c.store.askIn<Int>("a", "m"); assertEquals(listOf("m" to listOf("a")), f.inSpaces.toList()); f.chosen = listOf("a"); c.store.askIn<Int>("a", "m"); assertEquals(1, f.inSpaces.size)
        assertEquals("a", c.store.usualSpace()); f.chosen = emptyList(); assertEquals(HOME_SPACE, c.store.usualSpace())
    }

    //== Drafts
    private fun saved() = f.drafts.values.map { it.draft }
    private fun begin(s: Start = Start()) = c.write(s)!!
    @Test fun aDraftIsSaved() = runBlocking {
        val x = begin(); assertEquals("nothing before the user writes", 0, f.drafts.size); assertEquals(Route.Write(x.id), c.nav.now); assertTrue(x.draft.html.contains("<p>Asha</p>"))
        x.change { it.copy(subject = "Hi") }; x.flush(); assertEquals("Hi", saved().single().subject); assertEquals(Saving.Saved, x.state.value.saving); assertNull(f.asked("engage.draft.save")["read_at"]!!.jsonPrimitive.longOrNull)
        val at = saved().single().edited_at; x.change { it.copy(subject = "Hi you") }; x.flush(); assertEquals("based on the last one", at, f.asked("engage.draft.save")["read_at"]!!.jsonPrimitive.long); val n = f.of("engage.draft.save").size; x.flush(); assertEquals("only if there is something", n, f.of("engage.draft.save").size)
        x.close(); assertNull(c.writing(x.id)); assertEquals("Hi you", c.openDraft(x.id)!!.draft.subject)
    }
    @Test fun byItselfAfterAWhile() { val x = Writing(c, blankDraft(f.start, ME)!!, emptyList(), true, pause = 50); x.change { it.copy(subject = "a") }; x.change { it.copy(subject = "ab") }; until("saved") { saved().firstOrNull()?.subject == "ab" }; assertEquals(1, f.of("engage.draft.save").size) }
    @Test fun oneSaveAtATime() = runBlocking {
        val x = begin(); f.takes = 80; x.change { it.copy(subject = "a") }; val a = async(Dispatchers.Default) { x.flush() }; delay(30); x.change { it.copy(subject = "b") }; val b = async(Dispatchers.Default) { x.flush() }; a.await(); b.await()
        assertEquals("b", saved().single().subject); assertEquals("typed meanwhile is not lost", "b", x.draft.subject); assertEquals(2, f.of("engage.draft.save").size)
    }
    @Test fun withoutAWordItIsThrownAway() = runBlocking { val x = begin(); x.close(); assertTrue(f.drafts.isEmpty()); assertNull(c.writing(x.id)); begin(Start(listOf(Person("", "a@x.com")))).close(); assertEquals("from a link, it is kept", 1, f.drafts.size) }
    /** Its files are saved at once, so the draft is too. Without a word of the user it still goes away. */
    @Test fun anAnswerWithFilesThatIsLeft() = runBlocking {
        val d = blankDraft(f.start, ME)!!; val x = c.begin(d, listOf(DraftFile(d.id, Ids.new(), "a.pdf", "application/pdf", 3))); until("saved") { f.drafts.size == 1 && x.state.value.files.none { it.busy } }
        x.close(); assertTrue(f.drafts.isEmpty())
    }
    @Test fun aFileThatIsTakenAwayWhileItIsSent() = runBlocking {
        val x = begin(Start(listOf(Person("", "a@x.com")))); x.flush(); f.takes = 150; val a = async(Dispatchers.Default) { x.attach(listOf(file("a.pdf", byteArrayOf(1, 2, 3)))) }
        until("begun") { f.of("engage.device.draft.attach").isNotEmpty() }; x.remove(x.state.value.files.single()); a.await(); assertTrue(x.state.value.files.isEmpty()); assertTrue("also at Engage", f.drafts.getValue(x.id).files.isEmpty())
    }
    @Test fun changedElsewhere() = runBlocking {
        listen(); val x = begin(); x.change { it.copy(subject = "Mine") }; x.flush(); val d = f.drafts.getValue(x.id); f.drafts[x.id] = d.copy(draft = d.draft.copy(subject = "Theirs", edited_at = 9))
        x.change { it.copy(subject = "Mine 2") }; try { x.flush(); fail() } catch (e: BridgeException) { assertEquals("engage.draft_changed", e.code) }; assertEquals(Saving.Elsewhere, x.state.value.saving); assertEquals("nothing is lost without asking", "Theirs", saved().single().subject)
        x.change { it.copy(subject = "Mine 3") }; assertSame(x, x.keepMine()); assertEquals("Mine 3", saved().single().subject)
        // Sent or deleted elsewhere: it goes into a new one.
        f.drafts.clear(); x.change { it.copy(subject = "Mine 4") }; try { x.flush(); fail() } catch (_: BridgeException) {}; val y = x.keepMine(); y.flush(); assertNotEquals(x.id, y.id); assertEquals("Mine 4", saved().single().subject)
    }
    private fun file(name: String, bytes: ByteArray): Uri = Uri.parse("content://files/$name").also { u -> shadowOf(app.contentResolver).registerInputStreamSupplier(u) { ByteArrayInputStream(bytes) } }
    @Test fun files() = runBlocking {
        val x = begin(Start(listOf(Person("", "a@x.com")))); x.attach(listOf(file("a.pdf", byteArrayOf(1, 2, 3)), file("empty", ByteArray(0)), Uri.parse("file:///data/secret")))
        assertEquals(listOf(null, "The file is empty.", "This file cannot be read."), x.state.value.files.map { it.error }); assertEquals(listOf(3L), f.drafts.getValue(x.id).files.map { it.size }); assertTrue("the copy is deleted", java.io.File(f.calls.last { it.files.isNotEmpty() }.files[0].path).let { !it.exists() })
        assertNotNull(x.wrong()); x.state.value.files.filter { it.error != null }.forEach { x.remove(it) }; assertNull(x.wrong()); x.remove(x.state.value.files.single()); assertTrue(f.drafts.getValue(x.id).files.isEmpty())
        try { c.files.take(file("big", ByteArray(100)), 99); fail() } catch (e: NoFile) { assertTrue(e.reason.startsWith("A file can have up to")) }
    }
    @Test fun sendingAndUndoing() = runBlocking {
        val x = begin(); assertEquals("Add somebody who gets it.", x.wrong()); x.change { it.copy(recipients = listOf(Person("", "bob"))) }; assertEquals("“bob” is no address.", x.wrong()); x.change { it.copy(recipients = listOf(Person("", "a@x.com"))) }; assertNull(x.wrong())
        val q = x.send(null); assertEquals("queued", q.state); assertNull(c.writing(x.id)); x.change { it.copy(subject = "too late") }; x.flush(); assertEquals("", saved().single().subject); assertTrue(c.openDraft(x.id)!!.locked)
        val y = begin(); y.change { it.copy(subject = "Bye") }; y.flush(); f.fails = { if (it == "engage.draft.send") wrong("x") else null }; try { y.send(5); fail() } catch (_: BridgeException) {}; assertFalse(y.state.value.sending); assertNotNull("still open", c.writing(y.id))
        val back = y.discard()!!; assertFalse(y.id in f.drafts); val z = back(); assertEquals("Bye", z.draft.subject); assertNotEquals(y.id, z.id); assertNull("nothing in it", begin().discard())
    }
    @Test fun leftWithoutANetwork() = runBlocking { val x = begin(); f.fails = { wrong("db.busy", "Busy.") }; x.change { it.copy(subject = "a") }; try { x.close(); fail() } catch (_: BridgeException) {}; assertEquals(Saving.Failed, x.state.value.saving); assertSame("it is still there", x, c.openDraft(x.id)); f.fails = { null }; x.close(); assertEquals("a", saved().single().subject) }
    @Test fun answeringLoadsOlderTexts() { val t = f.mail("Plan"); val d = f.threads.getValue(t.thread.id); c.answer("one", d.messages[0], d.copy(bodies = emptyList())) { "then" }; until("open") { c.nav.now is Route.Write }; assertTrue(c.open.value.values.single().draft.html.contains("Hello from Plan")); assertTrue(f.asked("engage.thread.get")["older_texts"]!!.jsonPrimitive.boolean) }
    @Test fun withoutAnAccount() { f.start = f.start.copy(accounts = emptyList()); listen(); assertNull(c.write()); until("said") { said.isNotEmpty() }; assertEquals("Add an account in the settings first.", said[0].text) }
}
