package io.twodb.cord

import io.twodb.kit.Ids
import android.content.Intent
import android.net.Uri
import io.twodb.cord.ui.*
import io.twodb.kit.Home
import io.twodb.kit.Shows
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.ZoneId
import java.util.Locale

@RunWith(RobolectricTestRunner::class)
class WordsTest {
    private val f = FakeCord()
    private val names: NameOf = { id -> f.people.firstOrNull { it.id == id }?.name ?: "Somebody who left" }
    private val utc = Shows(ZoneId.of("UTC"), Locale.UK)

    @Test fun whatHappened() {
        fun said(json: String, by: String = BEN) = noticeText(Message("m", "c", sender_id = by, kind = "notice", notice = Json.parseToJsonElement(json), sent_at = 1), ME, names)
        val expected = listOf(
            "\"Created\"" to "Ben Cho made this group", "\"Left\"" to "Ben Cho left", "\"Pictured\"" to "Ben Cho changed the picture", """{"Added":{"user":"$ME"}}""" to "Ben Cho added you", """{"Removed":{"user":"$CLEO"}}""" to "Ben Cho removed Cleo Diaz",
            """{"Titled":{"title":"Garden"}}""" to "Ben Cho named the group “Garden”", """{"MadeAdmin":{"user":"$ME"}}""" to "Ben Cho made you an admin", """{"Pinned":{"message":"x"}}""" to "Ben Cho pinned a message", "null" to "", "\"New\"" to "", """{"New":3}""" to "",
        )
        for ((json, text) in expected) assertEquals(text, said(json))
        assertEquals("You left", said("\"Left\"", ME))
    }
    @Test fun calls() {
        fun said(state: String, by: String = BEN, video: Boolean = false, answered: Long? = null, ended: Long? = null) = callText(Call("c", "x", by, video, state, 0, answered, ended), ME)
        assertEquals(listOf("Voice call, 5 minutes", "Video call, going on", "Missed voice call", "Voice call, no answer", "Voice call, you declined", "Voice call, declined", "Missed video call", "Voice call, busy", "Voice call, ringing", "Voice call, it did not work"), listOf(
            said("ended", answered = 1000, ended = 301_400), said("running", video = true), said("missed"), said("cancelled", ME), said("declined"), said("declined", ME), said("busy", video = true), said("busy", ME), said("ringing"), said("failed"),
        ))
        assertEquals(listOf("0 seconds", "1 second", "1 minute", "1 hour 5 minutes", "2 hours"), listOf(lasted(400), lasted(1499), lasted(59_500), lasted(3_900_000), lasted(7_200_000)))
        assertEquals(listOf("0:00", "1:05", "1:01:01", "0:00"), listOf(clock(999), clock(65_000), clock(3_661_000), clock(-5)))
        assertEquals(listOf("999 B", "1 KB", "1.5 MB"), listOf(sizeText(999), sizeText(1999), sizeText(1_500_000)))
    }
    @Test fun seenAndTyping() {
        fun line(p: Presence?) = seenLine(p, utc, NOON)
        assertEquals(listOf(null, null, "online", "last seen just now", "last seen 1 min ago", "last seen 59 min ago", "last seen 11:00", "last seen 24 Dec"), listOf(
            line(null), line(Presence(false, null)), line(Presence(true, 5)), line(Presence(false, NOON - 59_000)), line(Presence(false, NOON - 60_000)), line(Presence(false, NOON - 3_599_000)), line(Presence(false, NOON - 3_600_000)), line(Presence(false, NOON - 86_400_000)),
        ))
        assertEquals(listOf("Ben is typing…", "Ben and Cleo are typing…", "3 people are typing…"), listOf(typingText(listOf("Ben")), typingText(listOf("Ben", "Cleo")), typingText(listOf("a", "b", "c"))))
    }
    @Test fun oneLineOfAMessage() {
        fun file(kind: String) = Attachment("a", "c", "m", null, "a.pdf", kind, 1)
        fun line(text: String = "", kind: String = "text", files: List<Attachment> = emptyList(), deleted: Boolean = false) = oneLine(kind, text, deleted, names, files)
        assertEquals(listOf("Hi @Ben Cho", "Deleted message", "🎤 Voice message", "📷 Picture", "🎬 Video", "📎 a.pdf", "📷 look", "📎 2 files"), listOf(
            line("**Hi** <@$BEN>"), line("x", deleted = true), line(kind = "voice"), line(files = listOf(file("image/png"))), line(files = listOf(file("video/mp4"))), line(files = listOf(file("application/pdf"))), line("look", files = listOf(file("image/png"))), line(files = List(2) { file("x/y") }),
        ))
    }
    @Test fun ticks() {
        val id = f.chat()
        val m = f.say(id, ME).message
        val people = f.people.associateBy { it.id }
        fun state(vararg r: Receipt, m1: Message = m) = sentState(m1, f.info(id).copy(receipts = r.toList()), people)
        assertEquals(Sent.Waiting, state(m1 = m.copy(number = null)))
        assertEquals(Sent.Sent, state(Receipt(id, BEN, 1, 1)))
        assertEquals("everybody counts", Sent.Arrived, state(Receipt(id, BEN, 1, 1), Receipt(id, CLEO, 1, 0)))
        assertEquals(Sent.Read, state(Receipt(id, BEN, 1, 1), Receipt(id, CLEO, 5, 5)))
        assertEquals("nobody says who has read a thread", Sent.Arrived, state(Receipt(id, BEN, 9, 9), Receipt(id, CLEO, 9, 9), m1 = m.copy(thread_id = "t")))
        assertEquals(Sent.Read, state(Receipt(id, BEN, 9, 9), Receipt(id, CLEO, 9, 9), m1 = m.copy(thread_id = "t", also_in_chat = true)))
        val agents = people + (CLEO to people[CLEO]!!.copy(kind = "agent"))
        assertEquals(Sent.Read, sentState(m, f.info(id).copy(receipts = listOf(Receipt(id, BEN, 1, 1))), agents))
        assertEquals(Sent.Sent, sentState(m, f.info(f.chat(members = listOf(ME))), people))
    }
    @Test fun daysWhoBeginsAndWhereTheNewOnesAre() {
        val c = f.chat()
        fun make(by: String, minutes: Int, kind: String = "text") = f.say(c, by, "x") { it.copy(sent_at = NOON + minutes * 60_000L, kind = kind) }
        val all = listOf(make(BEN, 0), make(BEN, 1), make(BEN, 9), make(ME, 10), make(BEN, 11, "notice"), make(BEN, 12), make(BEN, 13 * 60))
        fun show(after: Long? = null, zone: Shows = utc) = entries(all, zone, ME, after).map { when (it) { is MessageEntry -> if (it.first) "First" else "more"; is NoticeEntry -> "notice"; is DayEntry -> "day"; NewEntry -> "new" } }
        assertEquals(listOf("day", "First", "more", "First", "First", "notice", "First", "day", "First"), show())
        assertEquals(listOf("day", "First", "new", "First", "First", "First", "notice", "First", "day", "First"), show(1))
        assertEquals("neither one's own nor a notice is new", 6, show(3).indexOf("new"))
        assertFalse("new" in show(99))
        val byAgent = f.say(c, BEN, "x") { it.copy(sent_at = NOON + 60_000, via = "helper") }
        assertTrue("written for him by somebody else", (entries(listOf(all[0], byAgent), utc, ME, null).last() as MessageEntry).first)
        val keys = entries(all, utc, ME, 1).map { it.key }
        assertEquals("the list needs each only once", keys.size, keys.toSet().size)
    }
    @Test fun theListOfChats() {
        val now = System.currentTimeMillis()
        val (a, b, c, d) = listOf("Garden", "Old house", "Trips", "Cleo Diaz").map { f.chat(title = it) }
        f.say(b); f.say(a, ME); f.say(c)
        f.change(d) { it.copy(mine = it.mine!!.copy(pinned = true)) }
        f.change(b) { it.copy(mine = it.mine!!.copy(archived = true, muted_until = now + 9999)) }
        val direct = f.direct()
        val all = f.chats.keys.map(f::info)
        fun list(filter: Filter, word: String = "") = shownChats(all, filter, word) { it.chat.title.ifEmpty { "Ben Cho" } }.map { it.id }
        assertEquals(listOf(d, c, a, direct), list(Filter.All))
        assertEquals(listOf(c), list(Filter.Unread))
        assertEquals(listOf(d, c, a), list(Filter.Groups))
        assertEquals(listOf(b), list(Filter.Archive))
        assertEquals("a search finds the archive too", listOf(b), list(Filter.All, " HOUSE"))
        assertEquals(listOf(direct), list(Filter.Groups, "ben c"))
        assertEquals(emptyList<String>(), list(Filter.All, "arden"))
        assertTrue(f.info(b).muted(now) && !f.info(b).muted(now + 10_000))
    }
    @Test fun ids() {
        val all = List(2000) { Ids.new(5) } + Ids.new()
        assertEquals(all.sorted(), all)
        assertTrue(all.toSet().size == all.size && all.all(Ids::good))
        assertEquals("a clock that goes back changes nothing", true, Ids.new(3) > all.last())
        for (bad in listOf(null, "", "x", "81MAJME0000000000000000000", "01MAJME000000000000000000U", "01majme0000000000000000000", "01MAJME00000000000000000000")) assertFalse("$bad", Ids.good(bad))
    }
    @Test fun whomSomebodyIsAboutToMention() {
        val all = listOf("Ben Cho", "Cleo Diaz", "all")
        fun at(text: String, cursor: Int = text.length) = mentionAt(text, cursor, all)
        assertEquals(0 to all, at("@"))
        assertEquals(3 to listOf("Ben Cho"), at("Hi @be"))
        assertEquals(0 to listOf("Cleo Diaz"), at("@dia"))
        assertEquals(0 to listOf("Ben Cho"), at("@Ben and more", 4))
        for (no in listOf("", "Hi", "mail@b", "@xyz", "@\nb", "@Ben Cho")) assertNull(no, at(no))
    }

    //== Addresses
    private val chat = "01MAJCHAT00000000000000000".replace('U', '0')
    @Test fun addressesOfScreens() {
        val place = Place(chat); val thread = Place(chat, BEN)
        for (r in listOf(Route.Chats, Route.Threads, Route.Settings, Route.Starred, Route.NewChat, Route.AddServer, Route.NewGroup(), Route.NewGroup(chat), Route.Search("a & b?ü", chat, BEN), Route.Search(), Route.Talk(place), Route.Talk(place, ME), Route.Talk(thread), Route.Talk(thread, ME), Route.Info(chat), Route.Who(BEN)))
            assertEquals(r.path, r, Route.of(r.path))
        for (bad in listOf("", "x", "/x", "/chat", "/chat/x", "/chat/$chat/x", "/chat/$chat/thread", "/chat/$chat/thread/x", "/person/../x", "//evil.org/", "/chat/$chat/thread/$BEN/x")) assertNull(bad, Route.of(bad)?.takeIf { it != Route.Chats })
        assertNull((Route.of("/chat/$chat?at=x") as Route.Talk).at)
        fun link(s: String) = Route.ofLink(Uri.parse(s))
        assertEquals(Route.Talk(place, ME), link("https://a.example.com/cord/chat/$chat?at=$ME"))
        assertEquals(Route.Chats, link("https://a.example.com/cord"))
        for (bad in listOf("https://a.example.com/engage/x", "https://a.example.com/cordial", "https://a.example.com/cord-x/chat/$chat", "https://a.example.com/cordthreads", "ftp://a/cord/", "https://a.example.com/")) assertNull(bad, link(bad))
        assertEquals(Route.Talk(Place(chat, BEN), "m"), Route.to(Message("m", chat, thread_id = BEN, sender_id = ME, sent_at = 1)))
        assertEquals(Route.Talk(place, "m"), Route.to(Message("m", chat, thread_id = BEN, also_in_chat = true, sender_id = ME, sent_at = 1)))
    }
    @Test fun screensAboveEachOther() {
        val n = Nav()
        val talk = Route.Talk(Place(chat))
        assertFalse(n.back())
        n.go(talk); n.go(Route.Info(chat)); n.go(Route.Who(BEN))
        assertEquals(4, n.stack.value.size)
        n.back(); n.back()
        n.go(talk.copy(at = ME))
        assertEquals("the same chat is not opened twice", listOf(Route.Chats, talk.copy(at = ME)), n.stack.value)
        n.go(Route.Settings); assertEquals(listOf(Route.Chats, Route.Settings), n.stack.value)
        n.go(Route.Chats); assertEquals(listOf(Route.Chats), n.stack.value)
        n.start(Route.Chats); assertEquals(listOf(Route.Chats), n.stack.value)
        n.start(talk); n.go(Route.Who(BEN)); n.go(Route.Info(chat)); n.forget(chat)
        assertEquals(listOf(Route.Chats, Route.Who(BEN)), n.stack.value)
    }
    @Test fun linksOfOtherServers() {
        val a = Home("a", "https://a.example.com", ME, "1"); val a2 = a.copy(id = "a2"); val b = Home("b", "http://localhost:4000", ME, "2")
        fun home(link: String, open: Home? = a) = homeOf(Uri.parse(link), listOf(a, a2, b), open)
        assertEquals(listOf(a, a2, b, null, null, null), listOf(home("https://A.example.com/cord/"), home("https://a.example.com/cord/", a2), home("http://localhost:4000/cord/"), home("http://localhost:4001/cord/"), home("https://a.example.com.evil.org/cord/"), home("http://a.example.com/cord/")))
    }

    //== From other apps
    private fun wish(i: Intent) = wishOf(i, "io.twodb.cord") { it.scheme == "twodb-cord" }
    @Test fun whatOtherAppsAskFor() {
        assertEquals(Wish.Open("h", Route.Talk(Place(chat))), wish(Intent("open").putExtra("home", "h").putExtra("path", "/chat/$chat")))
        assertNull(wish(Intent("open").putExtra("path", "/../x")))
        assertNull(wish(Intent(Intent.ACTION_MAIN)))
        assertTrue(wish(Intent(Intent.ACTION_VIEW, Uri.parse("twodb-cord://signed-in?code=1"))) is Wish.SignedIn)
        assertTrue(wish(Intent(Intent.ACTION_VIEW, Uri.parse("https://a.example.com/cord/chat/$chat"))) is Wish.Link)
        assertNull(wish(Intent(Intent.ACTION_VIEW, Uri.parse("https://a.example.com/x"))))
        assertNull(wish(Intent(Intent.ACTION_VIEW)))
        assertNull(wish(Intent(Intent.ACTION_SEND)))
        val s = wish(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "x".repeat(30_000)).putExtra(Intent.EXTRA_SHORTCUT_ID, "h $chat")) as Wish.Send
        assertEquals(Triple(20_000, "h", chat), Triple(s.what.text.length, s.home, s.chat))
        assertNull((wish(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "x").putExtra(Intent.EXTRA_SHORTCUT_ID, "h ../x")) as Wish.Send).chat)
    }
    /** Otherwise another app could have this one send what only this one can read. */
    @Test fun nobodyCanHaveOurOwnFilesSent() {
        val good = Uri.parse("content://media/picker/1")
        val bad = listOf("file:///data/data/io.twodb.cord/shared_prefs/x.xml", "content://io.twodb.cord.files/sending/x", "content://0@io.twodb.cord.files/x", "https://a/b").map(Uri::parse)
        assertEquals(listOf(good), (wish(Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(bad + good))) as Wish.Send).what.files)
        for (u in bad) assertNull("$u", wish(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, u)))
        assertEquals(MOST_FILES, (wish(Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(List(50) { good }))) as Wish.Send).what.files.size)
    }
}
