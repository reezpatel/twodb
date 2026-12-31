package io.twodb.engage

import android.content.Intent
import android.net.Uri
import io.twodb.engage.sms.numbersOf
import io.twodb.engage.sms.smsCount
import io.twodb.engage.ui.*
import io.twodb.kit.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.*
import java.util.Locale

/** What needs no screen: days, rules, people, addresses. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class WordsTest {
    private val india = ZoneId.of("Asia/Kolkata")
    private fun day(t: String) = LocalDate.parse(t)
    private fun at(d: String, t: String, z: ZoneId = india) = atTime(day(d), LocalTime.parse(t), z)

    //== Days
    @Test fun timesInOtherZones() {
        assertEquals(Instant.parse("2026-07-01T04:00:00Z").toEpochMilli(), at("2026-07-01", "09:30"))
        val berlin = ZoneId.of("Europe/Berlin")
        // There is no 02:30 that night.
        assertEquals(LocalTime.of(3, 30), timeAt(at("2026-03-29", "02:30", berlin), berlin))
        assertEquals(day("2026-12-21"), startOfWeek(day("2026-12-24"), DayOfWeek.MONDAY)); assertEquals(day("2026-12-20"), startOfWeek(day("2026-12-20"), DayOfWeek.SUNDAY))
        assertEquals(DayOfWeek.SATURDAY, firstWeekday("saturday")); assertEquals(DayOfWeek.MONDAY, firstWeekday("x"))
        assertNull(dayOf("2026-02-29")); assertNull(dayOf("x"))
        // Before 1970 as well.
        assertEquals(day("1969-12-31"), utcDay(dayUtc(day("1969-12-31")) + 5)); assertEquals(day("1969-12-31"), utcDay(-1))
    }
    @Test fun usualTimesAreInTheFuture() {
        val morning = at("2026-12-26", "10:00")
        assertEquals(listOf(at("2026-12-26", "18:00"), at("2026-12-27", "08:00"), at("2026-12-28", "08:00")), usualTimes(india, morning).map { it.second })
        assertEquals("Tomorrow morning, 08:00", usualTimes(india, morning)[1].first)
        assertEquals(2, usualTimes(india, at("2026-12-26", "17:30")).size)
        // On a Monday, the next one is meant.
        assertEquals(at("2027-01-04", "08:00"), usualTimes(india, at("2026-12-28", "07:00")).last().second)
    }
    @Test fun whatACalendarShows() {
        assertEquals(day("2026-12-24") to 1, rangeOf(View.Day, day("2026-12-24"), DayOfWeek.MONDAY))
        assertEquals(day("2026-12-21") to 7, rangeOf(View.Week, day("2026-12-24"), DayOfWeek.MONDAY))
        assertEquals(day("2026-11-30") to 35, rangeOf(View.Month, day("2026-12-24"), DayOfWeek.MONDAY))
        assertEquals(day("2026-02-01") to 28, rangeOf(View.Month, day("2026-02-10"), DayOfWeek.SUNDAY))
        assertEquals(day("2026-08-01").let { startOfWeek(it, DayOfWeek.MONDAY) } to 42, rangeOf(View.Month, day("2026-08-15"), DayOfWeek.MONDAY))
        assertEquals(day("2026-02-28"), stepOf(View.Month, day("2026-01-31"), 1)); assertEquals(day("2026-12-17"), stepOf(View.Week, day("2026-12-24"), -1)); assertEquals(day("2026-12-25"), stepOf(View.Day, day("2026-12-24"), 1))
    }
    private fun on(a: Long, b: Long, whole: Boolean = false) = Occurrence(Event("e", "c", all_day = whole, starts_at = a, ends_at = b), a, b)
    private fun week(o: Occurrence) = place(o, india, day("2026-12-21"), 7)
    @Test fun whereAnEventIsDrawn() {
        assertEquals(Placed(parts = listOf(DayPart(1, 540, 630))), week(on(at("2026-12-22", "09:00"), at("2026-12-22", "10:30"))))
        assertEquals(listOf(DayPart(1, 1320, 1440), DayPart(2, 0, 360)), week(on(at("2026-12-22", "22:00"), at("2026-12-23", "06:00"))).parts)
        assertEquals(listOf(DayPart(1, 1320, 1440)), week(on(at("2026-12-22", "22:00"), at("2026-12-23", "00:00"))).parts)
        assertEquals(listOf(DayPart(0, 0, 60)), week(on(at("2026-12-20", "23:00"), at("2026-12-21", "01:00"))).parts)
        assertEquals(listOf(DayPart(1, 540, 540)), week(on(at("2026-12-22", "09:00"), at("2026-12-22", "09:00"))).parts)
        // A whole day is the same day everywhere.
        val feast = on(dayUtc(day("2026-12-24")), dayUtc(day("2026-12-26")), true)
        assertEquals(3..4, week(feast).whole); assertEquals(day("2026-12-24")..day("2026-12-25"), daysOf(feast, ZoneId.of("America/Los_Angeles")))
        assertEquals(0..6, week(on(dayUtc(day("2026-12-01")), dayUtc(day("2027-01-01")), true)).whole)
        assertEquals(Placed(), week(on(dayUtc(day("2026-12-28")), dayUtc(day("2026-12-29")), true)))
        assertEquals("longer than a day", 1..3, week(on(at("2026-12-22", "09:00"), at("2026-12-24", "10:00"))).whole)
    }
    @Test fun eventsAtTheSameTime() {
        fun p(a: Int, b: Int) = a to b
        assertEquals(listOf(Column(0, 2), Column(1, 2), Column(0, 2), Column(0, 1)), columns(listOf(p(0, 60), p(30, 90), p(60, 120), p(200, 260))))
        val many = List(60) { i -> p(i * 37 % 500, i * 37 % 500 + 20 + i * 13 % 90) }
        val c = columns(many)
        for (i in many.indices) for (j in 0 until i) if (many[i].first < many[j].second && many[j].first < many[i].second) assertTrue(c[i].at != c[j].at && c[i].of == c[j].of)
        assertEquals(listOf(0, 1, 0), lanes(listOf(0..2, 1..1, 3..4)))
    }
    @Test fun howAnEventLooks() {
        fun e(state: String = "confirmed", answer: String? = null) = Event("e", "c", starts_at = 0, ends_at = 1, state = state, guests = listOfNotNull(answer?.let { Guest(Person("", "Me@x.com"), it) }))
        val me = setOf("me@x.com")
        assertEquals(EventLook.Normal, lookOf(e(answer = "Yes"), me)); assertEquals(EventLook.Declined, lookOf(e(answer = "No"), me)); assertEquals(EventLook.Tentative, lookOf(e(answer = "Waiting"), me))
        assertEquals(EventLook.Declined, lookOf(e("cancelled", "Yes"), me)); assertEquals(EventLook.Tentative, lookOf(e("tentative"), me)); assertEquals(EventLook.Normal, lookOf(e(answer = "No"), setOf("b@x.com")))
    }
    @Test fun repeating() {
        val from = day("2026-12-24")
        for (rule in listOf("FREQ=DAILY", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR", "FREQ=MONTHLY;COUNT=5", "FREQ=YEARLY", "FREQ=WEEKLY;BYDAY=SU")) assertEquals(rule, writeRepeat(readRepeat(rule, india)!!, from, false, india))
        assertEquals("FREQ=WEEKLY;BYDAY=TH", writeRepeat(Repeat(Every.WEEKLY), from, false, india))
        val until = writeRepeat(Repeat(Every.DAILY, ends = Ends.Until(day("2026-12-31"))), from, false, india)
        assertEquals("FREQ=DAILY;UNTIL=20261231T182900Z", until); assertEquals(Ends.Until(day("2026-12-31")), readRepeat(until, india)!!.ends)
        assertEquals("FREQ=DAILY;UNTIL=20261231", writeRepeat(readRepeat("FREQ=DAILY;UNTIL=20261231", india)!!, from, true, india))
        // Kept as they are, rather than read wrongly.
        for (odd in listOf("FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYMONTHDAY=1,15", "FREQ=HOURLY", "INTERVAL=2", "FREQ=DAILY;BYDAY=MO", "FREQ=DAILY;UNTIL=20261231T990000Z", "")) assertNull(odd, readRepeat(odd, india))
        assertEquals("Every 2 weeks on Mon, Fri, until 2026-12-31", describeRepeat("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO;UNTIL=20261231", india, Locale.US)); assertEquals("Repeats in a special way", describeRepeat("FREQ=HOURLY", india))
    }

    //== The form for events
    private val all = Overview(accounts = listOf(Account("a", address = "me@x.com", name = "Me")), calendars = listOf(Calendar("c", "u", null, "Home"), Calendar("r", "u", null, "Fixed", read_only = true)))
    @Test fun aNewEvent() {
        val f = EventForm.new(all, "u", india, day("2026-12-24"), LocalTime.of(23, 30))
        assertEquals("c" to day("2026-12-25"), f.calendar to f.to); assertEquals(HOUR, f.ends - f.starts)
        assertEquals("It needs a title.", f.wrong()); assertEquals("Create a calendar first.", f.copy(calendar = "").wrong()); assertNull(f.copy(title = "x").wrong())
        assertEquals("It ends before it starts.", f.copy(title = "x", to = f.from).wrong())
        assertEquals("“bob” is no address.", f.copy(title = "x", guests = listOf(Person("", "bob"))).wrong())
        val whole = EventForm.new(all, "u", india, day("2026-12-24"), null).copy(title = " Feast ")
        assertNull(whole.wrong()); assertEquals("It ends before it starts.", whole.copy(to = day("2026-12-23")).wrong())
        val e = whole.event(all, "u", "Asha")
        assertEquals(listOf(dayUtc(day("2026-12-24")), dayUtc(day("2026-12-25"))), listOf(e.starts_at, e.ends_at)); assertEquals(Triple("Feast", "UTC", null), Triple(e.title, e.time_zone, e.organizer)); assertEquals("${e.id}@twodb", e.uid)
        val invited = f.copy(title = "x", guests = listOf(Person("", "b@x.com"))).event(all, "u", "Asha")
        assertEquals(Person("Asha", "me@x.com"), invited.organizer); assertEquals("Waiting", invited.guests.single().answer)
    }
    @Test fun theEndMovesWithTheStart() {
        val f = EventForm.new(all, "u", india, day("2026-12-24"), LocalTime.of(9, 0))
        assertEquals(LocalTime.of(15, 0), f.moveStart(LocalTime.of(14, 0)).end); assertEquals(day("2026-12-31"), f.moveFrom(day("2026-12-31")).to)
        assertEquals("not over midnight", LocalTime.of(23, 59), f.moveStart(LocalTime.of(23, 30)).end)
    }
    @Test fun changingASeries() {
        val first = Event("e", "c", "uid", "Yoga", starts_at = at("2026-12-01", "07:00"), ends_at = at("2026-12-01", "08:00"), time_zone = india.id, repeats = "FREQ=DAILY", over_at = 99, skipped = listOf(1), guests = listOf(Guest(Person("", "b@x.com"), "Yes")))
        val o = Occurrence(first, at("2026-12-10", "07:00"), at("2026-12-10", "08:00"))
        // Somebody in another place sees the times of the event.
        val f = EventForm.of(o, ZoneId.of("America/New_York"))
        assertEquals(listOf(india.id, day("2026-12-10"), LocalTime.of(7, 0), Part.This), listOf(f.zone, f.from, f.start, f.part))
        val moved = f.copy(part = Part.All).moveFrom(day("2026-12-11")).moveStart(LocalTime.of(6, 0)).event(all, "u", "")
        assertEquals("all of them move by a day", at("2026-12-02", "06:00") to at("2026-12-02", "07:00"), moved.starts_at to moved.ends_at)
        assertEquals("the rule is as it was" to 99L, "the rule is as it was" to moved.over_at); assertEquals("Yes", moved.guests.single().answer); assertEquals(listOf(1L), moved.skipped)
        val one = f.moveStart(LocalTime.of(6, 0)).event(all, "u", "")
        assertEquals(at("2026-12-10", "06:00") to null, one.starts_at to one.repeats)
        val later = f.copy(part = Part.From, repeat = Repeat(Every.WEEKLY)).event(all, "u", "")
        assertEquals(at("2026-12-10", "07:00") to "FREQ=WEEKLY;BYDAY=TH", later.starts_at to later.repeats); assertTrue(later.over_at > 1e14)
        // A rule that the form cannot show stays.
        val odd = EventForm.of(Occurrence(first.copy(repeats = "FREQ=MONTHLY;BYDAY=-1FR"), o.starts_at, o.ends_at), india)
        assertNull(odd.repeat); assertEquals("FREQ=MONTHLY;BYDAY=-1FR", odd.copy(part = Part.All).event(all, "u", "").repeats)
        val text = KitJson.encodeToString(EventForm.serializer(), f.copy(repeat = Repeat(Every.DAILY, ends = Ends.Until(day("2027-01-01")))))
        assertEquals("kept when the phone is turned", text, KitJson.encodeToString(EventForm.serializer(), KitJson.decodeFromString(EventForm.serializer(), text)))
    }
    @Test fun wholeDaysInTheForm() {
        val e = Event("e", "c", title = "Trip", all_day = true, starts_at = dayUtc(day("2026-12-24")), ends_at = dayUtc(day("2026-12-26")))
        val f = EventForm.of(Occurrence(e, e.starts_at, e.ends_at), ZoneId.of("America/New_York"))
        assertEquals(day("2026-12-24") to day("2026-12-25"), f.from to f.to); assertEquals(e.starts_at to e.ends_at, f.event(all, "u", "").let { it.starts_at to it.ends_at })
        val s = Shows(india, Locale.UK); val now = f.old!!
        assertEquals(2, whenOf(now, s).split(" to ").size)
    }
    @Test fun whichOnes() {
        assertEquals("\"All\"", which(Part.All, 5).toString()); assertEquals("""{"OnlyThis":{"starts_at":5}}""", which(Part.This, 5).toString()); assertEquals("""{"FromHere":{"starts_at":5}}""", which(Part.From, 5).toString())
    }

    //== People and addresses
    private fun p(a: String, n: String = "") = Person(n, a)
    private fun mail(sender: Person = p("a@x.com"), to: List<Person> = listOf(p("me@x.com")), cc: List<Person> = emptyList(), reply: List<Person> = emptyList(), way: String = "in", verified: String = "pass") = Message("m", account_id = "a", direction = way, sender = sender, recipients = to, cc = cc, reply_to = reply, verified = verified)
    @Test fun people() {
        assertEquals(listOf(p("asha@x.com", "Rao, Asha"), p("bruno@x.com"), p("c@x.com", "C")), readPeople("\"Rao, Asha\" <asha@x.com>, bruno@x.com;\nC <c@x.com>"))
        val m = mail(to = listOf(p("ME@x.com"), p("b@x.com")), cc = listOf(p("a@x.com"), p("b@x.com"), p("c@x.com")))
        assertEquals(Answer(listOf(p("a@x.com")), listOf(p("b@x.com"), p("c@x.com"))), answerTo(m, true, setOf("me@x.com"))); assertTrue(answerTo(m, false, setOf("me@x.com")).cc.isEmpty())
        assertEquals(listOf(p("list@x.com")), answerTo(mail(reply = listOf(p("list@x.com"))), false, emptySet()).recipients)
        assertEquals(listOf(p("b@x.com")), answerTo(mail(way = "out", to = listOf(p("b@x.com"))), false, setOf("a@x.com")).recipients)
        assertNotNull(doubt(mail(verified = "fail"))); assertNotNull(doubt(mail(p("bad@evil.com", "service@bank.com")))); assertNull(doubt(mail(p("a@x.com", "A@x.com")))); assertNull(doubt(mail(verified = "unknown"))); assertNull(doubt(mail(verified = "fail", way = "out")))
        val ids = listOf(Identity("a", "i", "Info@x.com", "Info"), Identity("other", "j", "me@x.com", "J"))
        assertEquals("i", sentTo(mail(cc = listOf(p("info@X.com"))), ids)?.id); assertNull(sentTo(mail(), ids))
    }
    @Test fun suggestions() {
        val found = listOf(p("asha@x.com", "Asha Rao"), p("natasha@x.com"))
        assertEquals(found, suggested(found, "ash", "ash", emptyList())); assertEquals(found.take(1), suggested(found, "ash", "asha r", emptyList())); assertTrue(suggested(found, "ash", "bruno@x.com", emptyList()).isEmpty()); assertTrue(suggested(found, "ash", " ", emptyList()).isEmpty())
        assertEquals(found.drop(1), suggested(found, "ash", "ash", listOf(p("ASHA@x.com")))); assertEquals(1, suggested(listOf(p("x@x.com")), "Boss", "boss", emptyList()).size)
    }
    @Test fun mailto() {
        val to = readMailto("MAILTO:a+1@x.com,b%40x.com,nobody?subject=Hi%20you&cc=c@x.com&body=1%0D%0A2&to=%ZZ&attach=/etc/passwd")
        assertEquals(Start(listOf(p("a+1@x.com"), p("b@x.com")), listOf(p("c@x.com")), emptyList(), "Hi you", "1\n2"), to)
    }
    private fun wish(i: Intent) = wishOf(i, "io.twodb.engage") { it.scheme == "twodb-engage" && it.host == "signed-in" }
    @Test fun whatOtherAppsAskFor() {
        fun view(u: String, a: String = Intent.ACTION_VIEW) = Intent(a, Uri.parse(u))
        assertEquals("a@x.com", (wish(view("mailto:a@x.com?subject=Hi", Intent.ACTION_SENDTO)) as Wish.Write).what.start.recipients.single().address)
        assertEquals(Wish.Open(null, Route.SmsNew("+49170, 0171", "Hi you")), wish(view("smsto:+49 170;0171?body=Hi%20you", Intent.ACTION_SENDTO)))
        assertEquals("Later", (wish(view("sms:123").putExtra("sms_body", "Later")) as Wish.Open).route.let { (it as Route.SmsNew).text })
        assertTrue(wish(view("twodb-engage://signed-in?code=1")) is Wish.SignedIn); assertTrue(wish(view("https://a.example/engage/mail/inbox")) is Wish.Link); assertNull(wish(view("https://a.example/cord/x"))); assertNull(wish(view("file:///data/x")))
        assertEquals(Wish.GmailConnected(MAIL_ACCOUNT), wish(view("twodb-engage://gmail-connected?account=$MAIL_ACCOUNT")))
        assertNull(wish(view("twodb-engage://gmail-connected?account=javascript%3Aalert(1)")))
        assertNull(wish(view("twodb-engage://gmail-connected?account=$MAIL_ACCOUNT&code=secret")))
        val own = Uri.parse("content://io.twodb.engage.files/x"); val other = Uri.parse("content://media/1"); val hidden = Uri.parse("content://0@io.twodb.engage.files/x")
        val send = Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(own, other, hidden, Uri.parse("file:///data/data/io.twodb.engage/x"))).putExtra(Intent.EXTRA_TEXT, "See").putExtra(Intent.EXTRA_SUBJECT, "S").putExtra(Intent.EXTRA_EMAIL, arrayOf("a@x.com", "x"))
        val w = (wish(send) as Wish.Write).what
        assertEquals("never our own files", listOf(other), w.files); assertEquals(Start(listOf(p("a@x.com")), subject = "S", text = "See"), w.start)
        assertNull("nothing in it", wish(Intent(Intent.ACTION_SEND)))
        assertEquals(Wish.Open("h", Route.Contacts), wish(Intent("open").putExtra("home", "h").putExtra("path", "/contacts"))); assertNull(wish(Intent("open").putExtra("path", "https://evil.example")))
    }
    @Test fun addressesOfScreens() {
        val id = Ids.new()
        val all = listOf(Route.Mail(), Route.Mail("trash", id, null, true), Route.Mail("all", null, id), Route.Conversation(id), Route.Write(id), Route.Days(), Route.Days(View.Week), Route.Days(View.Month, day("2026-12-24")), Route.Contacts, Route.Person(id), Route.SmsList(), Route.SmsList("codes"), Route.SmsTalk(id), Route.SmsNew("+49 1, 2", "a&b=c?"), Route.Search("a b", "sms"), Route.Settings(), Route.Settings("phone"), Route.AddServer)
        for (r in all) assertEquals(r, Route.of(r.path))
        for (bad in listOf("x", "/x", "/mail/x", "/mail/all/1", "/mail/a/$id/b", "/settings/x", "/contacts/x", "/sms/x", "/calendar/x")) assertNull(bad, Route.of(bad))
        assertEquals(Route.SmsList(), Route.of("/sms?view=x")); assertEquals(Route.Search("a"), Route.of("/search?q=a&in=x"))
        assertEquals(Route.Conversation(id), Route.ofLink(Uri.parse("https://a.example/engage/mail/inbox/$id"))); assertEquals(Route.Mail(), Route.ofLink(Uri.parse("https://a.example/engage"))); assertNull(Route.ofLink(Uri.parse("https://a.example/engagement/mail"))); assertNull(Route.ofLink(Uri.parse("ftp://a.example/engage/")))
    }
    @Test fun goingBack() {
        val n = Nav(); val id = Ids.new()
        n.go(Route.Contacts); n.go(Route.Person(id)); n.go(Route.Person(id)); assertEquals(listOf(Route.Mail(), Route.Contacts, Route.Person(id)), n.stack.value)
        n.go(Route.Days()); assertEquals(listOf(Route.Mail(), Route.Days()), n.stack.value)
        n.go(Route.Settings()); n.go(Route.Settings("phone")); n.go(Route.Settings()); assertEquals(3, n.stack.value.size)
        assertTrue(n.back()); assertTrue(n.back()); assertFalse(n.back())
        n.start(Route.SmsTalk(id)); assertEquals(listOf(Route.Mail(), Route.SmsList(), Route.SmsTalk(id)), n.stack.value)
        n.forget(Route.SmsTalk(id)); assertEquals(Route.SmsList(), n.now); n.start(Route.Mail()); n.forget(Route.Mail()); assertEquals(listOf(Route.Mail()), n.stack.value)
    }
    @Test fun whichWorkspaceALinkIsOf() {
        val (a, b) = Home("a", "https://x.example", ME, "w") to Home("b", "https://x.example:8443", ME, "w")
        assertEquals(b, homeOf(Uri.parse("https://X.example:8443/engage/"), listOf(a, b), a)); assertEquals(a, homeOf(Uri.parse("https://x.example/engage/"), listOf(a, b), null)); assertNull(homeOf(Uri.parse("http://x.example/engage/"), listOf(a, b), a))
    }

    //== Conversations, labels, rules
    private fun info(id: String, place: String = "inbox", unread: Boolean = false, labels: List<String> = emptyList(), star: Boolean = false, snooze: Long? = null) = ThreadInfo(Thread(id, place = place, starred = star, snoozed_until = snooze), labels, unread)
    @Test fun changesAndTheWayBack() {
        val all = listOf(info("a", unread = true, labels = listOf("l")), info("b", "archive", star = true), info("c", snooze = 5))
        for (p in listOf(Patch("trash"), Patch(read = true), Patch(starred = true), Patch(muted = true), Patch(snooze = 9), Patch(snooze = 0), Patch("archive", add = listOf("l")), Patch(remove = listOf("l", "m")))) for (t in all) assertEquals(t, t.changed(p).changed(t.back(p)))
        val r = requests(List(1201) { info("$it") to Patch(if (it % 2 == 0) "archive" else "inbox") })
        fun ids(x: kotlinx.serialization.json.JsonObject) = x.getValue("ids") as kotlinx.serialization.json.JsonArray
        assertTrue(r.all { ids(it).size <= 500 }); assertEquals(1201, r.flatMap(::ids).toSet().size); assertTrue(requests(listOf(info("a") to Patch())).isEmpty())
        assertEquals("\"Never\"", requests(listOf(info("a") to Patch(snooze = 0)))[0]["snooze"].toString()); assertEquals("""{"Until":{"at":7}}""", requests(listOf(info("a") to Patch(snooze = 7)))[0]["snooze"].toString()); assertEquals("null", requests(listOf(info("a") to Patch("spam")))[0]["snooze"].toString())
        assertTrue(info("a", snooze = 10).snoozed(5)); assertFalse(info("a", snooze = 10).snoozed(15))
    }
    private fun l(id: String, inside: String? = null, at: Double = 0.0) = Label(id, name = id, color = "#000000", inside = inside, position = at)
    @Test fun labelsInsideEachOther() {
        fun show(all: List<Label>) = tree(all).joinToString(" ") { "${it.first.id}${it.second}" }
        assertEquals("a0 c1 b0", show(listOf(l("c", "a"), l("b", null, 2.0), l("a", null, 1.0)))); assertEquals("a0", show(listOf(l("a", "gone")))); assertEquals("a0", show(listOf(l("a", "a")))); assertEquals(2, tree(listOf(l("a", "b"), l("b", "a"))).size)
        val all = listOf(l("a"), l("b", "a"), l("c", "b"), l("d"))
        assertEquals("not inside itself or its own", listOf("d"), placesFor(all[0], all).map { it.first.id }); assertEquals(4, placesFor(null, all).size); assertEquals(listOf("a", "d"), placesFor(all[1], all).map { it.first.id })
    }
    @Test fun rulesInWords() {
        val r = Rule("r", name = "R", conditions = listOf(Condition("From", "bob"), Condition("HasFile")), actions = listOf("MarkRead", "label a", "label x").map(::actionOf))
        assertEquals("If sender has “bob” and it has a file: mark as read, label “a”, label “deleted”", describe(r, listOf(l("a")))); assertEquals("""{"Label":{"label":"a"}}""", actionOf("label a").toString()); assertEquals("label a", wordOf(actionOf("label a"))); assertEquals("Star", wordOf(actionOf("Star")))
    }
    @Test fun accountsWithAProblem() {
        val a = Account("a", address = "a@x.com"); fun words(x: Account) = problemOf(x, { "at $it" }, 1000)
        assertNull(words(a)); assertNull(words(a.copy(access_until = 1000 + DAY))); assertEquals(true to "Broken", words(a.copy(state = "failed", problem = "Broken"))); assertTrue(words(a.copy(state = "needs_sign_in"))!!.second.contains("connected again"))
        assertEquals(false to "The access to a@x.com ends at 2000. Sign in again before that.", words(a.copy(access_until = 2000))); assertEquals(true, words(a.copy(access_until = 1000))!!.first)
    }

    //== SMS
    @Test fun numbers() {
        assertEquals(listOf("+919876543210", "0171"), numbersIn("+91 98765-43210; 0171, 12, Asha, 0171")); assertEquals(listOf("+49170", "*100#"), numbersOf(Uri.parse("smsto:+49%20170,*100%23?body=1,2"))); assertTrue(numbersOf(Uri.parse("tel:123")).isEmpty()); assertTrue(numbersOf(null).isEmpty())
        assertTrue(canAnswer(listOf("+49 170-1"))); assertFalse(canAnswer(listOf("BANK"))); assertFalse(canAnswer(listOf("123", "BANK"))); assertFalse(canAnswer(emptyList())); assertFalse("short codes are nobody's number", isNumber("1234"))
    }
    @Test fun howManySms() {
        assertEquals(1, smsCount("a".repeat(160))); assertEquals(2, smsCount("a".repeat(161))); assertEquals(3, smsCount("a".repeat(307))); assertEquals(1, smsCount("ü".repeat(160))); assertEquals(2, smsCount("€".repeat(81)))
        assertEquals(1, smsCount("ç".repeat(70))); assertEquals(2, smsCount("ç".repeat(71))); assertEquals(3, smsCount("ç".repeat(135))); assertEquals(1, smsCount(""))
    }
    @Test fun colors() { assertEquals(colorOf("#112233"), colorOf("#123")); assertEquals(colorOf("#71717a"), colorOf("red; x")); assertEquals(colorOf("#71717a"), colorOf(null)) }
    @Test fun refusedInWords() { assertEquals("The draft “Lunch”", whatOf(Refused(1, "draft", "Lunch", "x", "y", 1))); assertEquals("Something", whatOf(Refused(1, "x", " ", "x", "y", 1))) }
}
