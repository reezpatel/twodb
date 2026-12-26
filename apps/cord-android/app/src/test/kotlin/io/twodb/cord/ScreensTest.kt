package io.twodb.cord

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.test.core.app.ApplicationProvider
import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The app without its Rust library. */
class TestCord : CordApp() {
    var bridge = FakeBridge()
    override suspend fun open(): AppBridge = bridge
}

/** The whole app, from the activity to the calls into Rust. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = TestCord::class, qualifiers = "w411dp-h891dp-xhdpi")
class ScreensTest {
    @get:Rule val ui = createEmptyComposeRule()
    private val app: TestCord = ApplicationProvider.getApplicationContext()
    private val f = FakeCord()
    private val garden = f.chat()
    private val ben = f.direct()
    private var screen: ActivityController<MainActivity>? = null

    private fun start(intent: Intent? = null, signedIn: Boolean = true) {
        if (signedIn) app.bridge.all += f
        screen = Robolectric.buildActivity(MainActivity::class.java, intent ?: Intent(Intent.ACTION_MAIN)).setup()
    }
    private fun open(path: String) = Intent("open").putExtra("home", f.home.id).putExtra("path", path)
    @After fun end() { screen?.close(); app.session.value?.end() }

    private fun until(what: String, yes: () -> Boolean) = try { ui.waitUntil(8000) { yes() } } catch (e: ComposeTimeoutException) { throw AssertionError("not reached: $what\n" + shown(), e) }
    private fun shown() = ui.onAllNodes(SemanticsMatcher("all") { true }, true).fetchSemanticsNodes().mapNotNull { n -> (n.config.getOrNull(SemanticsProperties.Text)?.joinToString() ?: n.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString()) }.joinToString(" | ")
    private fun named(t: String) = hasText(t) or hasContentDescription(t)
    private fun see(t: String): SemanticsNodeInteraction { until(t) { ui.onAllNodes(named(t)).fetchSemanticsNodes().isNotEmpty() }; return ui.onAllNodes(named(t)).onFirst() }
    private fun seePart(t: String) { until(t) { ui.onAllNodes(hasText(t, true) or hasContentDescription(t, true)).fetchSemanticsNodes().isNotEmpty() } }
    private fun gone(t: String) = until("without $t") { ui.onAllNodes(named(t)).fetchSemanticsNodes().isEmpty() }
    private fun tap(t: String) { see(t).performClick(); ui.waitForIdle() }
    private fun write(label: String, t: String) { see(label); ui.onNode(hasSetTextAction() and (hasContentDescription(label) or hasText(label))).performTextInput(t); ui.waitForIdle() }
    private fun back() { ui.runOnUiThread { screen!!.get().onBackPressedDispatcher.onBackPressed() }; ui.waitForIdle() }
    /** Presses the message or chat with this text for long. */
    private fun options(t: String) {
        see(t)
        // A quote of it has the same text, but is not the last one in its message.
        val those = ui.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.OnLongClick) and (named(t) or hasAnyDescendant(hasText(t))), true)
        val i = those.fetchSemanticsNodes().indexOfFirst { n -> n.config.getOrNull(SemanticsProperties.ContentDescription)?.contains(t) == true || own(n).let { it.last() == t || it.first() == t } }
        those[i].performSemanticsAction(SemanticsActions.OnLongClick)
        ui.waitForIdle()
    }
    private fun own(n: androidx.compose.ui.semantics.SemanticsNode): List<String> = n.children.flatMap { c -> listOfNotNull(c.config.getOrNull(SemanticsProperties.Text)?.joinToString()) + own(c) }.ifEmpty { listOf("") }

    @Test fun signingIn() {
        start(signedIn = false)
        see("Sign in to your TwoDB server.")
        app.bridge.fail = wrong("server.not_twodb", "There is no TwoDB at this address.")
        write("Address of the server", "a.example.com"); tap("Sign in with a code")
        see("There is no TwoDB at this address.")
        app.bridge.fail = null
        tap("Sign in with a code"); see("ABCD-EFGH")
        tap("Cancel"); see("Sign in")
        // Back from the browser.
        app.bridge.next = f
        ui.runOnUiThread { screen!!.newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("twodb-cord://signed-in?code=1"))) }
        see("Chats"); seePart("Garden")
        assertEquals("a.example.com", app.kit.lastServer)
    }

    @Test fun writingAndChangingAMessage() {
        f.say(ben, text = "Lunch?"); f.change(ben) { it.copy(mine = it.mine!!.copy(read = 9)) }
        start(); tap("Ben Cho")
        see("Lunch?")
        write("Write a message", "Yes, **one**"); tap("Send")
        see("Yes, one"); assertEquals("Yes, **one**", f.messages.last().message.text)
        see("Sent")
        options("Yes, one"); tap("Edit"); see("Changing your message")
        ui.onNode(hasSetTextAction()).performTextReplacement("At two"); tap("Save")
        see("At two"); see("edited")
        options("Lunch?"); tap("Quote"); write("Write a message", "OK"); tap("Send"); see("OK")
        assertEquals(f.messages[0].message.id, f.messages.last().message.quote_id)
        options("Lunch?"); tap("👍"); see("👍 from You"); tap("👍 from You"); gone("👍 from You")
        options("Lunch?"); assertEquals("only what one wrote oneself", 0, ui.onAllNodes(named("Edit")).fetchSemanticsNodes().size)
        tap("Star"); see("Starred")
        options("At two"); tap("Delete for everybody"); see("Delete this message?")
        ui.onAllNodes(named("Delete for everybody")).filterToOne(hasClickAction()).performClick()
        see("This message was deleted")
        back(); see("Chats")
    }
    @Test fun withoutANetwork() {
        f.offline = true; f.state.value = SyncState(last_sync = 1, problem = Problem("server.unreachable", "x"), unsent = true)
        start(open("/chat/$ben"))
        write("Write a message", "later"); tap("Send")
        see("later"); see("Not sent yet")
        // A short gap is not worth a word.
        ui.mainClock.advanceTimeBy(5000)
        see("No connection. What you wrote is sent as soon as there is one.")
        val before = f.syncs
        tap("Try now"); until("asked again") { f.syncs > before }
        options("later"); assertEquals("the server does not know it yet", 0, ui.onAllNodes(named("Pin for everybody")).fetchSemanticsNodes().size)
    }
    @Test fun whatWasRefused() {
        f.waiting += listOf(Refused(1, "message", "Garden", "cord.not_found", "You are not in this chat.", 1, "my words"), Refused(2, "row", null, "x", "It is full.", 1))
        f.state.value = SyncState(last_sync = 1, refused = 2)
        start()
        see("Your message was not accepted"); see("Garden: You are not in this chat."); see("my words"); see("1 more")
        tap("Copy the text")
        assertEquals("my words", app.getSystemService(android.content.ClipboardManager::class.java).primaryClip!!.getItemAt(0).text)
        tap("OK"); see("A change was undone"); see("It is full."); tap("OK"); gone("A change was undone")
    }
    @Test fun aChatThatGoesAway() {
        f.say(garden, text = "Hello")
        start(open("/chat/$garden")); see("Hello")
        f.chats.remove(garden); f.changed()
        see("This chat is not there"); tap("To the chats")
        see("Chats"); gone("Garden")
    }
    @Test fun onlyAdminsWrite() {
        f.change(garden) { it.copy(chat = it.chat.copy(who_writes = "admins"), members = it.members.map { m -> m.copy(admin = m.user_id == BEN) }) }
        f.say(garden, text = "News")
        start(open("/chat/$garden")); see("News")
        assertEquals(0, ui.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        seePart("admins")
    }
    @Test fun aNewGroup() {
        start(); tap("New chat"); tap("New group")
        write("Name", "Trips"); tap("Cleo Diaz"); tap("Create")
        see("Write the first message.")
        assertEquals("Trips" to setOf(ME, CLEO), f.chats.values.last().let { it.chat.title to it.members.map { m -> m.user_id }.toSet() })
        back(); see("Chats")
    }
    @Test fun muteAndArchive() {
        f.say(garden, text = "Hello"); f.change(garden) { it.copy(mine = it.mine!!.copy(read = 9)) }
        start(); see("Garden"); options("Garden")
        tap("Mute"); tap("Always"); see("Garden, muted")
        assertEquals(io.twodb.cord.ui.ALWAYS, f.chats[garden]!!.mine!!.muted_until)
        options("Garden, muted"); tap("Archive"); gone("Garden, muted"); tap("Archive 1"); see("Garden, muted")
    }
    @Test fun aLinkInAMessage() {
        val far = f.say(garden, text = "far").message.id
        f.say(ben, text = "see https://twodb.example.com/cord/chat/$garden?at=$far and https://example.org/x")
        start(open("/chat/$ben")); seePart("see https")
        fun press(part: String) = ui.onNode(hasText("see https", true), true).performFirstLinkClick { (it.item as androidx.compose.ui.text.LinkAnnotation.Url).url.contains(part) }
        press("example.org"); ui.waitForIdle()
        assertEquals("https://example.org/x", shadowOf(app).nextStartedActivity?.dataString)
        press("twodb")
        see("far"); assertNull("a link of Cord stays here", shadowOf(app).nextStartedActivity)
    }
    @Test fun whatAnotherAppShares() {
        start(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "shared words"))
        tap("Garden")
        see("shared words"); see("Send")
        assertEquals("it can still be changed", 0, f.of("cord.message.send").size)
        assertEquals("shared words", app.session.value!!.store.draft(garden).text)
    }
    @Test fun aDraftIsSavedWhenTheAppIsLeft() {
        start(); see("Garden")
        val s = app.session.value!!
        app.kit.seen()
        // While somebody types, nothing is saved. Leaving does not wait for that, as Android may end the app at any moment.
        var n = 0
        val typing = s.scope.launch { while (true) { s.store.setDraft(garden) { it.copy(text = "half ${n++}") }; kotlinx.coroutines.delay(20) } }
        runBlocking { kotlinx.coroutines.delay(300) }
        val before = f.of("cord.device.save_draft").size
        app.kit.left()
        until("saved") { f.of("cord.device.save_draft").size > before }
        typing.cancel()
        // A recording does not go on in the pocket.
        app.kit.seen(); ui.waitForIdle()
        s.player.state.value = Player.Now("a", playing = true, at = 0, length = 9)
        app.kit.left()
        until("paused") { shadowOf(android.os.Looper.getMainLooper()).idle(); s.player.state.value?.playing == false }
    }
    @Test fun tooManyFilesAtOnce() {
        start(); see("Garden")
        val s = app.session.value!!
        val said = java.util.concurrent.CopyOnWriteArrayList<String>()
        val listening = s.scope.launch(kotlinx.coroutines.Dispatchers.Unconfined) { s.said.collect { said += it } }
        s.store.setDraft(garden) { d -> d.copy(files = List(MOST_FILES) { NewFile(Ids.new(), "/x", "a", "text/plain", 1) }) }
        runBlocking { s.take(Shared("", listOf(Uri.parse("content://other/one"))), garden) }
        assertEquals(listOf("A message can have up to 30 files."), said)
        listening.cancel()
    }
    @Test fun aChatThatIsNotOnAnyScreenIsNotKeptUpToDate() {
        f.say(garden, text = "Hello")
        start(open("/chat/$garden")); see("Hello")
        val s = app.session.value!!
        assertTrue(garden in s.store.places.value)
        back(); see("Chats")
        until("closed") { s.store.places.value.isEmpty() }
    }
    @Test fun whereAndroidEndedTheAppItGoesOn() {
        f.say(garden, text = "Hello")
        start(open("/chat/$garden")); see("Hello"); tap("Options of this chat"); tap("About this chat"); see("About this group")
        val stack = app.session.value!!.nav.stack.value
        // As after the process has ended: nothing in memory, only what Android has kept.
        ui.runOnUiThread { app.session.value!!.nav.stack.value = listOf(Route.Chats) }
        app.session.value!!.nav.start(Route.Chats)
        runBlocking { app.session.value!!.nav.start(stack[1]); app.session.value!!.nav.go(stack[2]) }
        ui.runOnUiThread { screen!!.recreate() }; see("About this group"); back(); see("Hello"); back(); see("Chats")
    }
    @Test fun searching() {
        f.say(garden, text = "some milk"); f.say(garden, text = "bread")
        start(); tap("Search messages"); see("Search all messages")
        write("Search messages", "milk")
        until("a question") { f.of("cord.search").any { of(it, "text") == "milk" } }
        seePart("some milk"); assertEquals(0, ui.onAllNodes(hasText("bread", true)).fetchSemanticsNodes().size)
    }
    @Test fun settings() {
        start(); tap("Settings"); see("Workspace")
        ui.onNode(hasScrollAction()).performScrollToNode(hasText("Others see", true))
        val rows = ui.onAllNodes(isToggleable())
        rows[0].performClick()
        until("saved") { f.preference != null }
        assertFalse(f.preference!!.receipts && f.preference!!.presence)
        assertEquals(Ids.derived("cord.preference", ME), f.preference!!.id)
    }
    @Test fun signingOutAsksIfSomethingWouldBeLost() {
        app.bridge.unsent += f.home.id
        start(); tap("Settings"); tap("Options for Garden"); tap("Sign out")
        see("Sign out of “Garden”?"); ui.onAllNodes(named("Sign out")).filterToOne(hasClickAction()).performClick()
        see("Something is not sent yet"); assertEquals(1, app.bridge.all.size)
        tap("Sign out and lose it")
        see("Sign in to your TwoDB server.")
    }
    @Test fun aWorkspaceThatWasTakenAway() {
        start(); see("Chats"); until("the name") { app.kit.names.value.values.first() == "Garden" }
        app.bridge.removed.trySend(Removed(f.home, "access_removed", true))
        see("“Garden” is gone from this phone"); seePart("What was not sent before is lost."); tap("OK")
        see("Sign in to your TwoDB server.")
    }

    //== Looks that are easily forgotten. Everything has to be there and to have a name.
    private fun tour() {
        val top = f.say(ben, text = "Lunch at **one**? <@all>").message.id
        f.say(ben, ME, "A longer text that needs more than one line on any phone, whatever its size is"); f.say(ben, text = "```\nlet x = 1;\n```\n- [x] done")
        f.edit(top) { it.copy(reactions = listOf(Reaction(top, BEN, "👍", ben, 1)), thread = ThreadInfo(2, NOON, listOf(BEN), true, 1), attachments = listOf(Attachment("a", ben, top, "f", "report.pdf", "application/pdf", 9))) }
        f.say(garden, kind("voice")); f.people += Person("01MAJAGENT0000000000000000", "agent", "Helper")
        start(); see("Chats")
        val nav = app.session.value!!.nav
        for (r in listOf(Route.Chats, Route.Threads, Route.Settings, Route.Starred, Route.Search("x"), Route.NewChat, Route.NewGroup(), Route.NewGroup(garden), Route.Info(garden), Route.Info(ben), Route.Who(BEN), Route.Talk(Place(garden)), Route.Talk(Place(ben, top)), Route.Talk(Place(ben)), Route.AddServer)) {
            ui.runOnUiThread { nav.start(r) }; ui.waitForIdle(); Thread.sleep(60); ui.waitForIdle()
            val nodes = ui.onAllNodes(hasClickAction()).fetchSemanticsNodes()
            assertTrue("$r", nodes.isNotEmpty())
            for (n in nodes) {
                fun said(x: androidx.compose.ui.semantics.SemanticsNode): Boolean = x.config.contains(SemanticsProperties.ContentDescription) || x.config.contains(SemanticsProperties.Text) || x.config.contains(SemanticsProperties.EditableText) || x.children.any(::said)
                assertTrue("$r: a button without a name at ${n.boundsInRoot}", said(n))
                val b = n.boundsInRoot
                assertTrue("$r: outside of the screen: $b ${n.config}", b.left >= 0 && b.right <= app.resources.displayMetrics.widthPixels + 1)
            }
        }
    }
    private fun kind(k: String) = BEN.also { f.say(garden, BEN, "") { m -> m.copy(kind = k) } }
    @Test fun large() { org.robolectric.RuntimeEnvironment.setFontScale(2f); tour() }
    @Config(qualifiers = "ar-rEG-ldrtl-w360dp-h640dp-night-xhdpi") @Test fun fromRightToLeftDarkAndSmall() = tour()
    @Config(qualifiers = "w1200dp-h800dp-xhdpi") @Test fun onATablet() { tour(); see("Chats") }
    @Config(sdk = [29]) @Test fun onTheOldestPhone() = tour()
    @Config(sdk = [36]) @Test fun onANewOne() = tour()
}
