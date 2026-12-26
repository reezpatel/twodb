package io.twodb.cord

import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class StoreTest {
    private val f = FakeCord()
    private val chat = f.chat()
    private val place = Place(chat)
    private val awake = MutableStateFlow(true)
    private val seen = MutableStateFlow(true)
    private var now = 0L

    private fun test(work: suspend TestScope.(Store) -> Unit) = runTest {
        val s = Store(f, backgroundScope, awake, seen)
        backgroundScope.launch { s.run() }
        wait(200)
        work(s)
    }
    private fun TestScope.wait(ms: Long) { advanceTimeBy(ms); runCurrent() }
    private fun Store.at(p: Place = place) = places.value[p.key]!!
    private fun Store.texts(p: Place = place) = at(p).messages.map { it.message.text }
    private suspend fun code(work: suspend () -> Unit): String? = try { work(); null } catch (e: BridgeException) { e.code }

    //== Loading
    @Test fun aLongChatIsLoadedInBothDirectionsWithoutHolesAndWithoutAllOfIt() {
        f.many(chat, 1000)
        f.change(chat, false) { it.copy(mine = it.mine!!.copy(read = 1000)) }
        test { s ->
            assertEquals(Opened("end"), s.open(place))
            assertEquals(listOf("m941", "m1000", true, false), listOf(s.texts().first(), s.texts().last(), s.at().before, s.at().after))
            repeat(9) { s.older(place) }
            assertEquals(listOf(400, "m401", "m800", true, true), listOf(s.texts().size, s.texts().first(), s.texts().last(), s.at().before, s.at().after))
            repeat(3) { s.newer(place) }
            val numbers = { s.at().messages.map { it.message.number!! } }
            assertEquals(listOf(581L, 980L, 400L), listOf(numbers().first(), numbers().last(), numbers().toSet().size.toLong()))
            // Something new far below does not make a hole.
            f.say(chat); wait(200)
            assertEquals(listOf<Any>(581L, 980L, 400, true), listOf(numbers().first(), numbers().last(), numbers().size, s.at().after))
            s.open(place, end = true)
            assertEquals(listOf("x", false), listOf(s.texts().last(), s.at().after))
            repeat(20) { s.older(place) }
            assertEquals(listOf<Any>("m1", false), listOf(s.texts().first(), s.at().before))
            val asked = f.of("cord.message.list").size
            s.older(place)
            assertEquals("there is nothing more", asked, f.of("cord.message.list").size)
            s.newer(place)
            assertEquals("what was dropped above can be loaded again", listOf<Any>("m61", true), listOf(s.texts().first(), s.at().before))
        }
    }
    @Test fun itOpensAtTheFirstNewOne() {
        f.many(chat, 500)
        f.change(chat, false) { it.copy(mine = it.mine!!.copy(read = 490)) }
        test { s ->
            assertEquals(Opened("new", 490), s.open(place))
            assertEquals("m500", s.texts().last())
            s.close(place)
            f.change(chat) { it.copy(mine = it.mine!!.copy(read = 100)) }
            assertEquals(Opened("new", 100), s.open(place))
            // Twenty that are known, and then what is new.
            assertEquals(listOf("m81", "m160", true, true), listOf(s.texts().first(), s.texts().last(), s.at().before, s.at().after))
        }
    }
    @Test fun jumpingToAMessageAndToOneThatIsNotThere() {
        f.many(chat, 500)
        test { s ->
            s.open(place, end = true)
            val far = f.messages[99].message.id
            assertEquals(Opened(far), s.open(place, far))
            assertTrue(s.texts().contains("m100") && s.at().before && s.at().after)
            val before = s.texts()
            f.say(chat); wait(200)
            assertEquals("the part does not grow with each change", before, s.texts())
            assertEquals("cord.not_found", code { s.open(place, Ids.new()) })
            assertEquals("what was shown stays", before, s.texts())
            assertNull(s.at().error)
        }
    }
    @Test fun whatIsAboveIsClearedElsewhere() {
        f.many(chat, 100)
        test { s ->
            s.open(place, end = true)
            assertTrue(s.at().before)
            f.change(chat) { it.copy(mine = it.mine!!.copy(cleared = 30)) }; wait(200)
            assertEquals(listOf<Any>("m41", true), listOf(s.texts().first(), s.at().before))
            f.change(chat) { it.copy(mine = it.mine!!.copy(cleared = 40)) }; wait(200)
            assertEquals(listOf<Any>("m41", false), listOf(s.texts().first(), s.at().before))
        }
    }
    @Test fun aChatThatIsNotThere() = test { s ->
        val gone = Place(Ids.new())
        assertEquals("cord.not_found", code { s.open(gone) })
        assertNotNull(s.at(gone).error)
        s.close(gone)
        assertNull(s.places.value[gone.key])
    }
    @Test fun whatChangesIsShown() {
        f.many(chat, 100)
        test { s ->
            s.open(place, end = true)
            f.say(chat, text = "new"); wait(100)
            assertEquals("new", s.texts().last())
            f.edit(f.messages[90].message.id) { it.copy(message = it.message.copy(text = "changed")) }; wait(100)
            assertTrue("changed" in s.texts())
            assertEquals("new", s.known.value.chats[chat]!!.last!!.message.text)
            f.change(chat) { it.copy(mine = it.mine!!.copy(cleared = 1000)) }; wait(100)
            assertEquals(0, s.texts().size)
            s.close(place); f.say(chat); wait(100)
            assertNull("one that is closed is not loaded", s.places.value[place.key])
        }
    }
    @Test fun manyChangesAreReadOnceOverAgain() = test { s ->
        s.open(place); wait(200)
        val before = f.of("cord.start").size
        repeat(300) { f.changed() }; wait(1000)
        assertTrue("${f.of("cord.start").size - before}", f.of("cord.start").size - before in 1..3)
        seen.value = false; wait(1000)
        val out = f.of("cord.start").size
        repeat(30) { f.changed(); wait(100) }
        assertTrue("slower if nobody looks", f.of("cord.start").size - out <= 5)
    }
    @Test fun thePlaceUnderTheScrollBar() {
        f.many(chat, 1000)
        test { s ->
            s.open(place, end = true)
            assertEquals(f.messages[989].message.id, s.openAt(place, 990))
            assertEquals("it is there already", "m1000", s.texts().last())
            assertEquals(f.messages[299].message.id, s.openAt(place, 300))
            assertTrue(s.texts().first() == "m271" && s.at().before && s.at().after)
            assertEquals(f.messages[0].message.id, s.openAt(place, 0))
            f.fails = { unreachable }
            assertNull(s.openAt(place, 700))
        }
    }
    @Test fun messagesThatWaitAreTheLastOnes() {
        f.many(chat, 80)
        test { s ->
            s.open(place, end = true)
            f.offline = true
            s.send(place, "waits"); s.send(place, "too"); wait(100)
            f.say(chat, text = "from somebody"); wait(100)
            assertEquals(listOf("from somebody", "waits", "too"), s.texts().takeLast(3))
            repeat(2) { s.older(place) }
            assertEquals(f.messages.size, s.texts().toSet().size.let { s.texts().size })
        }
    }
    @Test fun threadsArePlacesOfTheirOwn() {
        val top = f.say(chat, text = "top").message.id
        repeat(5) { f.say(chat, text = "r$it") { m -> m.copy(thread_id = top) } }
        f.say(chat, text = "chat")
        test { s ->
            val t = Place(chat, top)
            f.edit(top) { it.copy(thread = ThreadInfo(5, 1, unread = 2)) }
            assertEquals(Opened("new", f.messages[4].message.number!! - 1), s.open(t))
            assertEquals(listOf("top", "r0", "r1", "r2", "r3", "r4") to top, s.texts(t) to s.at(t).top?.message?.id)
            s.open(place, end = true)
            assertEquals(listOf("top", "chat"), s.texts())
        }
    }

    //== Writing
    @Test fun sendingEditingAndReacting() = test { s ->
        s.open(place)
        val file = java.io.File.createTempFile("cord", ".bin").apply { writeText("x") }
        val id = s.send(place, "with a file", listOf(NewFile(Ids.new(), file.path, "a.txt", "text/plain", 1)), quote = null); wait(100)
        assertEquals(1 to file.path, f.calls.last { it.method == "cord.message.send" }.files.size to f.calls.last { it.method == "cord.message.send" }.files[0].path)
        assertFalse("the copy is not needed any more", file.exists())
        assertEquals(listOf("aa"), s.at().messages.last().attachments.map { it.place })
        s.edit(id, "changed"); s.react(s.at().messages.last(), "👍"); wait(100)
        assertEquals("changed" to listOf("👍"), s.at().messages.last().let { it.message.text to it.reactions.map { r -> r.emoji } })
        s.react(s.at().messages.last(), "👍"); wait(100)
        assertEquals(0, s.at().messages.last().reactions.size)
        f.fails = { wrong("cord.not_allowed", "No.") }
        assertEquals("cord.not_allowed", code { s.edit(id, "y") })
        f.fails = { null }
        s.send(place, "only in the chat", also = true); wait(100)
        assertFalse("there is no thread that it could also be in", s.at().messages.last().message.also_in_chat)
    }
    @Test fun manyFilesStayInOrder() = test { s ->
        val files = List(30) { NewFile(Ids.new(), "/none/$it", "$it", "x", 1) }
        s.send(place, "", files)
        val rows = f.messages.last().attachments
        assertEquals((0 until 30).map { "$it" }, rows.sortedBy { it.place }.map { it.name })
    }
    @Test fun settingsOfAChatAreChangedAsTheyAreNow() = test { s ->
        // Another device has pinned it a moment ago, and this one does not know yet.
        f.chats[chat] = f.chats[chat]!!.let { it.copy(mine = it.mine!!.copy(pinned = true)) }
        s.saveMine(chat) { it.copy(archived = true) }
        assertEquals(true to true, f.chats[chat]!!.mine!!.let { it.pinned to it.archived })
        f.many(chat, 5); s.clear(chat)
        assertEquals(5L, f.chats[chat]!!.mine!!.cleared)
    }
    @Test fun whatIsLeftWhileItLoads() = test { s ->
        f.takes = 100
        val opening = backgroundScope.launch { s.open(place) }
        wait(50); s.close(place); wait(1000)
        assertTrue(opening.isCompleted)
        assertNull("nothing of it stays in memory", s.places.value[place.key])
    }
    @Test fun whoeverTypesAtOnceIsFasterThanTheSavedDraft() {
        f.drafts = mapOf(chat to "from before"); f.takes = 500
        test { s ->
            s.setDraft(chat) { it.copy(text = "new") }; wait(1000)
            assertEquals("new", s.draft(chat).text)
        }
    }
    @Test fun draftsAreKeptButNotWithEachLetter() {
        f.drafts = mapOf(chat to "from before")
        test { s ->
            assertEquals("from before", s.draft(chat).text)
            for (t in listOf("a", "ab", "abc")) { s.setDraft(chat) { it.copy(text = t) }; wait(100) }
            assertEquals(0, f.of("cord.device.save_draft").size)
            wait(700)
            assertEquals(listOf("abc"), f.of("cord.device.save_draft").map { of(it, "text") })
            // While one is changed, what was written before counts.
            s.setDraft(chat) { it.copy(editing = f.say(chat), kept = "abc", text = "edited") }; wait(700)
            assertEquals(1, f.of("cord.device.save_draft").size)
            s.setDraft(chat) { Draft() }; wait(700)
            assertEquals("", of(f.of("cord.device.save_draft").last(), "text"))
            assertEquals(emptyMap<String, Draft>(), s.drafts.value)
        }
    }

    //== Reading
    @Test fun readingIsToldOnceAndNeverBackwards() {
        f.many(chat, 50)
        test { s ->
            for (n in 1L..40) s.seen(place, n)
            wait(300)
            assertEquals(listOf("40"), f.of("cord.message.read").map { of(it, "number") })
            s.seen(place, 30); wait(300)
            assertEquals(1, f.of("cord.message.read").size)
            seen.value = false
            s.seen(place, 50); wait(300)
            assertEquals("nobody looks", 1, f.of("cord.message.read").size)
            seen.value = true
            // Marked as unread by hand: looking at it again is enough.
            s.saveMine(chat) { it.copy(unread_mark = true) }; wait(200)
            s.seen(place, 40); wait(300)
            assertEquals(2 to false, f.of("cord.message.read").size to f.chats[chat]!!.mine!!.unread_mark)
        }
    }

    //== The live connection
    private val still = "\"Still\""
    @Test fun onlyOneConnectionAndOnlyWhileAwake() = test { s ->
        assertEquals(1 to false, f.streams.size to s.live.value)
        f.hear(still); wait(200)
        assertTrue(s.live.value)
        val syncs = f.syncs
        f.hear(still); wait(200)
        assertEquals("a sign of life is no news", syncs, f.syncs)
        f.hear("""{"Changed":{"chat":"$chat","message":null}}"""); wait(200)
        assertEquals(syncs + 1, f.syncs)
        repeat(20) { f.hear("""{"Changed":{"chat":"$chat","message":null}}""") }; wait(300)
        assertTrue("several at once are one sync", f.syncs <= syncs + 3)
        awake.value = false; wait(100)
        assertEquals(0 to false, f.streams.size to s.live.value)
        val opened = f.streamsOpened
        wait(3_600_000)
        assertEquals("nothing runs", opened, f.streamsOpened)
        awake.value = true; wait(100)
        assertEquals(1, f.streams.size)
    }
    @Test fun aServerThatIsAwayIsAskedLessAndLess() {
        f.reachable = false
        test { s ->
            wait(10 * 60_000)
            assertTrue("${f.streamsOpened}", f.streamsOpened in 12..25)
            val n = f.streamsOpened
            f.reachable = true
            s.tryNow(); wait(100)
            assertEquals("a new network is used at once", n + 1 to 1, f.streamsOpened to f.streams.size)
        }
    }
    @Test fun aSilentConnectionIsGivenUp() = test { s ->
        repeat(4) { f.hear(still); wait(30_000); assertEquals(1, f.streamsOpened) }
        wait(47_000)
        assertEquals(2 to false, f.streamsOpened to s.live.value)
        f.hear(still); wait(10); f.streams[0].close(); wait(1500)
        assertEquals("one that the server has closed", 3, f.streamsOpened)
    }
    @Test fun othersTypeAndAreThere() = test { s ->
        f.hear("""{"Typing":{"chat":"$chat","thread":null,"user":"$BEN"}}"""); f.hear("""{"Typing":{"chat":"$chat","thread":null,"user":"$ME"}}""")
        f.hear("""{"Presence":{"user":"$BEN","online":true,"last_seen":null}}"""); f.hear("""{"Presence":{"user":"$CLEO","online":false,"last_seen":5}}"""); wait(10)
        assertEquals(mapOf(chat to setOf(BEN)), s.typing.value)
        assertEquals(mapOf(BEN to Presence(true, null), CLEO to Presence(false, 5)), s.presence.value)
        wait(5000); f.hear("""{"Typing":{"chat":"$chat","thread":null,"user":"$BEN"}}"""); wait(5000)
        assertEquals(1, s.typing.value.size)
        wait(1100)
        assertEquals(0, s.typing.value.size)
        val syncs = f.syncs
        repeat(5) { f.hear("""{"Receipt":{"chat":"$chat","user":"$BEN","delivered":1,"read":1}}""") }; wait(1000)
        assertEquals("ticks are not urgent", syncs, f.syncs)
        wait(600)
        assertEquals(syncs + 1, f.syncs)
        awake.value = false; wait(10)
        assertEquals(0, s.presence.value.size)
    }
    @Test fun theServerKnowsWhatIsLookedAt() = test { s ->
        s.look(place); wait(100)
        assertEquals("not without a connection", 0, f.of("cord.live.looking").size)
        s.typing(place)
        f.hear(still); wait(100)
        fun last() = f.of("cord.live.looking").last().let { of(it, "chat") to of(it, "hidden") }
        assertEquals(chat to "false", last())
        s.setVisible(false); wait(100)
        assertEquals(null to "true", last())
        s.setVisible(true); wait(100)
        assertEquals(chat to "false", last())
        s.look(null); wait(100)
        assertEquals(null to "false", last())
        val n = f.of("cord.live.looking").size
        f.streams[0].close(); wait(1500); f.hear(still); wait(100)
        assertEquals("told again to a new connection", n + 1, f.of("cord.live.looking").size)
        for (at in listOf(10_000L, 10_500, 12_999, 13_000)) s.typing(place, at)
        wait(10)
        assertEquals(2, f.of("cord.live.typing").size)
        s.typing(place, 5000); wait(10)
        assertEquals("the clock was set back", 3, f.of("cord.live.typing").size)
    }

    //== Files and what was refused
    @Test fun whatWasRefusedIsToldUntilItIsDismissed() {
        f.waiting += Refused(1, code = "x", message = "No.", time = 1, text = "lost")
        f.state.value = SyncState(refused = 1)
        test { s ->
            assertEquals(listOf("lost"), s.refused.value.map { it.text })
            s.dismiss(1); wait(10)
            assertEquals(0 to 0, s.refused.value.size to f.waiting.size)
        }
    }
    @Test fun filesOnTheirWay() = test { s ->
        f.sending += Upload("file", 10, 3, "uploading")
        f.state.value = SyncState(files_waiting = 1); wait(10)
        assertEquals(3L, s.uploads.value["file"]?.sent)
        f.sending[0] = Upload("file", 10, 7, "failed", Problem("x", "No.")); wait(800)
        assertEquals(7L, s.uploads.value["file"]?.sent)
        s.retry(Attachment("a", chat, "m", "file", "n", "k", 10))
        assertEquals("waiting", s.uploads.value["file"]?.state)
        f.sending.clear(); f.state.value = SyncState(); wait(10)
        assertEquals(0, s.uploads.value.size)
    }
    @Test fun aCopyThatCannotBeRead() {
        f.fails = { wrong("db.broken", "The copy is broken.") }
        test { s ->
            assertEquals("The copy is broken." to false, s.known.value.error to s.known.value.ready)
            f.fails = { null }; s.again(); wait(100)
            assertEquals(null to true, s.known.value.error to s.known.value.ready)
            f.fails = { wrong("db.broken") }; f.changed(); wait(100)
            assertTrue("what was there stays", s.known.value.ready && s.known.value.error == null && s.known.value.chats.isNotEmpty())
        }
    }

    //== Lists
    @Test fun aListLoadsMoreAndReadsItselfAgain() = test {
        val all = List(130) { MessageInfo(Message("$it", chat, sender_id = BEN, sent_at = 1)) }
        val asked = mutableListOf<Pair<String?, Int>>()
        val l = Pages(backgroundScope) { after, count -> asked += after to count; if (after == "bad") throw wrong("x", "No."); val from = after?.toInt() ?: 0; Page(all.drop(from).take(count), next = (from + count).takeIf { it < all.size }?.toString()) }
        l.reload(); wait(10)
        l.more(); wait(10); l.more(); wait(10); l.more(); wait(10)
        assertEquals(all.map { it.message.id } to listOf(null to 50, "50" to 50, "100" to 50), l.state.value.messages.map { it.message.id } to asked.toList())
        l.reload(); wait(10)
        assertEquals("as many as before", null to 130, asked.last())
        l.state.value = l.state.value.copy(next = "bad"); l.more(); wait(10)
        assertEquals("No." to 130, l.state.value.error to l.state.value.messages.size)
    }

    //== What a screen with messages does
    @Test fun writingInAChat() = test { s ->
        val said = mutableListOf<String>()
        val t = Talk(s, place, backgroundScope).apply { say = { said += it } }
        val info = f.info(chat)
        t.open(); wait(50)
        t.type("  Hi @Ben Cho and @all  "); t.send(info); wait(100)
        assertEquals("Hi <@$BEN> and <@all>", f.messages.last().message.text)
        assertEquals("" to "end", s.draft(chat).text to t.state.value.goTo?.key)
        t.type("   "); t.send(info); wait(100)
        assertEquals("nothing to send", 1, f.messages.size)
        // Changing one puts aside what is being written.
        t.type("half"); t.edit(f.messages.last(), info)
        assertEquals("Hi @Ben Cho and @all", s.draft(chat).text)
        t.type("Hi @Cleo Diaz"); t.send(info); wait(100)
        assertEquals("Hi <@$CLEO>" to "half", f.messages.last().message.text to s.draft(chat).text)
        t.edit(f.messages.last(), info); t.edit(f.messages.last(), info); t.stopEditing()
        assertEquals("half", s.draft(chat).text)
        val edits = f.of("cord.message.edit").size
        t.edit(f.messages.last(), info); t.send(info); wait(100)
        assertEquals("nothing has changed", edits, f.of("cord.message.edit").size)
        // The text below a file can go away, but not all of a message.
        f.edit(f.messages.last().message.id) { it.copy(attachments = listOf(Attachment("a", chat, it.message.id, "f1", "x", "x/y", 1))) }
        t.edit(f.messages.last(), info); t.type(""); t.send(info); wait(100)
        assertEquals(edits + 1 to "", f.of("cord.message.edit").size to f.messages.last().message.text)
        f.edit(f.messages.last().message.id) { it.copy(attachments = emptyList()) }
        t.edit(f.messages.last(), info); t.send(info); wait(100)
        assertEquals("this would be empty", edits + 1, f.of("cord.message.edit").size)
        t.stopEditing()
        // With a quote.
        t.quote(f.messages.last()); t.send(info); wait(100)
        assertEquals("half" to f.messages[0].message.id, f.messages.last().message.let { it.text to it.quote_id })
        assertNull(s.draft(chat).quote)
        // What cannot be kept comes back.
        f.fails = { if (it == "cord.message.send") wrong("cord.not_allowed", "Only admins write here.") else null }
        t.type("again"); t.send(info); wait(100)
        assertEquals("again" to listOf("Only admins write here."), s.draft(chat).text to said)
        t.send(info); t.type("newer"); wait(100)
        assertEquals("but not over something newer", "newer", s.draft(chat).text)
    }
    @Test fun jumpingInAChat() {
        f.many(chat, 300)
        val top = f.messages[0].message.id
        val reply = f.say(chat, text = "reply", tell = false) { it.copy(thread_id = top) }.message.id
        test { s ->
            val said = mutableListOf<String>()
            val t = Talk(s, place, backgroundScope).apply { say = { said += it } }
            t.open(); wait(50)
            assertEquals("new" to 0L, t.state.value.goTo!!.key to t.state.value.newAfter)
            val id = f.messages[200].message.id
            t.jump(id); wait(50)
            val first = t.state.value.goTo!!
            assertEquals(listOf(id, true, id), listOf(first.key, first.center, t.state.value.marked))
            t.jump(id); wait(50)
            assertNotEquals("the same place can be asked for again", first.turn, t.state.value.goTo!!.turn)
            wait(2300)
            assertNull(t.state.value.marked)
            t.jump(Ids.new()); wait(50); t.jump(reply); wait(50)
            assertEquals(listOf("This message is not there any more.", "This message is in a thread."), said)
            var to: Route? = null
            Talk(s, Place(chat, top), backgroundScope).apply { elsewhere = { to = it }; open(); wait(50); jump(id); wait(50) }
            assertEquals(Route.Talk(place, id), to)
            t.select("a"); t.select("b"); t.select("a")
            assertEquals(setOf("b"), t.state.value.selected)
            t.close(); val calls = f.calls.size; t.toEnd(); wait(50)
            assertEquals("a closed one does nothing", calls, f.calls.size)
        }
    }
    @Test fun whomOneCanMention() = test { s ->
        val t = Talk(s, place, backgroundScope)
        assertEquals(listOf("Ben Cho", "Cleo Diaz", "all"), t.names(f.info(chat)))
        assertEquals(listOf("Ben Cho"), t.names(f.info(f.direct())))
        val big = f.info(chat).let { c -> c.copy(members = List(21) { Member(chat, "p$it") } + Member(chat, ME)) }
        assertFalse("all" in t.names(big))
        assertTrue("in a small group, everybody can", "all" in t.names(big.copy(members = big.members.takeLast(20))))
        assertTrue("all" in t.names(big.copy(members = big.members.map { it.copy(admin = it.user_id == ME) })))
    }
}
