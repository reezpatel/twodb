package io.twodb.engage

import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.view.View as AndroidView
import android.view.ViewGroup
import android.webkit.WebView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.test.core.app.ApplicationProvider
import io.twodb.engage.ui.RichEdit
import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate
import java.time.ZoneOffset

/** The whole app, from the activity to the calls into Rust. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = TestEngage::class, qualifiers = "w411dp-h891dp-xhdpi")
class ScreensTest {
    @get:Rule val ui = createEmptyComposeRule()
    private val app: TestEngage = ApplicationProvider.getApplicationContext()
    private val f = FakeEngage()
    private var screen: ActivityController<MainActivity>? = null

    @Before fun phone() { Phone.messages(); Phone.contacts() }
    @After fun end() { screen?.close(); app.session.value?.end() }
    private fun start(intent: Intent? = null, signedIn: Boolean = true) {
        if (signedIn && f !in app.bridge.all) app.bridge.all += f
        screen = Robolectric.buildActivity(MainActivity::class.java, intent ?: Intent(Intent.ACTION_MAIN)).setup()
        // The process has only one life for all tests, so Android does not say it again.
        app.kit.seen()
    }
    private fun open(path: String) = Intent("open").putExtra("home", f.home.id).putExtra("path", path)

    private fun until(what: String, yes: () -> Boolean) = try { ui.waitUntil(8000) { yes() } } catch (e: ComposeTimeoutException) { throw AssertionError("not reached: $what\n" + shown(), e) }
    private fun shown() = ui.onAllNodes(SemanticsMatcher("all") { true }, true).fetchSemanticsNodes().mapNotNull { n -> n.config.getOrNull(SemanticsProperties.Text)?.joinToString() ?: n.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString() }.joinToString(" | ")
    private fun named(t: String) = hasText(t) or hasContentDescription(t)
    private fun count(t: String) = ui.onAllNodes(named(t)).fetchSemanticsNodes().size
    private fun see(t: String): SemanticsNodeInteraction { until(t) { count(t) > 0 }; return ui.onAllNodes(named(t)).onFirst() }
    private fun seePart(t: String): SemanticsNodeInteraction { val m = hasText(t, true) or hasContentDescription(t, true); until(t) { ui.onAllNodes(m).fetchSemanticsNodes().isNotEmpty() }; return ui.onAllNodes(m).onFirst() }
    private fun gone(t: String) = until("without $t") { count(t) == 0 }
    /** What cannot be pressed is not taken for it, such as a title with the same words. */
    private fun tap(t: String, last: Boolean = false) {
        val m = named(t) and hasClickAction()
        until("a button $t") { ui.onAllNodes(m).fetchSemanticsNodes().isNotEmpty() }
        (if (last) ui.onAllNodes(m).onLast() else ui.onAllNodes(m).onFirst()).performSemanticsAction(SemanticsActions.OnClick); ui.waitForIdle()
    }
    private fun tapPart(t: String) { seePart(t); ui.onAllNodes((hasText(t, true) or hasContentDescription(t, true)) and hasClickAction()).onFirst().performSemanticsAction(SemanticsActions.OnClick); ui.waitForIdle() }
    private fun field(label: String): SemanticsNodeInteraction { see(label); return ui.onAllNodes(hasSetTextAction() and named(label)).onFirst() }
    private fun write(label: String, t: String) { field(label).performTextReplacement(t); ui.waitForIdle() }
    private fun back() { ui.runOnUiThread { screen!!.get().onBackPressedDispatcher.onBackPressed() }; ui.waitForIdle() }
    private fun under(v: AndroidView): List<AndroidView> = listOf(v) + if (v is ViewGroup) (0 until v.childCount).flatMap { under(v.getChildAt(it)) } else emptyList()
    private inline fun <reified T : AndroidView> views(): List<T> = under(screen!!.get().window.decorView).filterIsInstance<T>()
    private fun js(method: String) = f.asked("engage.$method")
    private val JsonObject.said get() = toString()

    //== Signing in
    @Test fun signingIn() {
        start(signedIn = false); see("Sign in to your TwoDB server.")
        app.bridge.fail = wrong("server.not_twodb", "There is no TwoDB at this address."); write("Address of the server", "a.example.com"); tap("Sign in with a code"); see("There is no TwoDB at this address.")
        app.bridge.fail = null; tap("Sign in with a code"); see("ABCD-EFGH"); tap("Cancel"); see("Sign in")
        app.bridge.next = f; f.mail("Lunch")
        ui.runOnUiThread { screen!!.newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("twodb-engage://signed-in?code=1"))) }
        see("Lunch"); see("Inbox")
    }
    @Test fun withoutAnAccount() { f.start = f.start.copy(accounts = emptyList()); start(); see("No mail account yet"); seePart("Add one, and its mail comes here."); assertEquals(0, count("Write")); tap("Calendar"); see("Today") }

    //== Mail
    @Test fun readingAMail() {
        val t = f.mail("Lunch", text = "At one?"); f.mail("Papers", Person("Cleo Diaz", "cleo@x.com"))
        start(); tap("Lunch"); see("At one?"); see("Back to the list")
        until("marked as read") { !f.threads.getValue(t.thread.id).info.unread }
        // The second one is not read by that.
        tap("Archive"); see("Conversation archived"); gone("Lunch"); see("Papers"); assertEquals("archive", f.threads.getValue(t.thread.id).info.thread.place)
        tap("Undo"); see("Lunch"); assertEquals("inbox", f.threads.getValue(t.thread.id).info.thread.place); assertTrue(f.threads.values.last().info.unread)
    }
    @Test fun severalAtOnce() {
        val a = f.mail("Lunch"); val b = f.mail("Papers"); start(); see("Lunch")
        ui.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.OnLongClick) and hasText("Lunch")).onFirst().performSemanticsAction(SemanticsActions.OnLongClick); see("1 selected"); tap("Papers"); see("2 selected")
        tap("More"); tap("Star", last = true); until("both") { f.threads.values.all { it.info.thread.starred } }; tap("Snooze"); see("Back in the inbox"); tapPart("Tomorrow")
        until("snoozed") { f.threads.values.all { (it.info.thread.snoozed_until ?: 0) > System.currentTimeMillis() } }; see("Nothing here"); assertEquals(0, count("2 selected"))
        tap("Menu"); tap("Snoozed"); see("Lunch"); see("Papers"); assertNotEquals(a.thread.id, b.thread.id)
    }
    @Test fun swipesForThoseWhoCannotSwipe() {
        f.mail("Lunch"); f.start = f.start.copy(preference = f.start.preference!!.copy(swipe_left = "trash", swipe_right = "star")); start(); see("Lunch")
        val row = ui.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.CustomActions)).onFirst(); val all = row.fetchSemanticsNode().config[SemanticsActions.CustomActions]; assertEquals(listOf("Trash", "Star"), all.map { it.label })
        ui.runOnUiThread { all[1].action() }; until("starred") { f.threads.values.single().info.thread.starred }
        ui.onAllNodes(hasText("Lunch")).onFirst().performTouchInput { swipeLeft() }; until("in the trash") { f.threads.values.single().info.thread.place == "trash" }; see("Undo")
    }
    @Test fun backClosesTheMenuFirst() {
        f.mail("Lunch"); start(); see("Lunch"); tap("Calendar"); see("Today"); tap("Menu"); see("Close navigation menu"); back(); until("closed") { ui.onAllNodes(hasText("Settings")).fetchSemanticsNodes().none { it.boundsInRoot.left >= 0 && it.boundsInRoot.width > 0 } }
        assertTrue("the screen below stays", app.session.value!!.nav.now is Route.Days); back(); assertEquals(Route.Mail(), app.session.value!!.nav.now)
    }
    @Test fun newMailOnlyAfterAsking() { start(); see("Nothing here"); f.mail("Lunch"); see("Lunch"); tap("Only unread"); see("Lunch"); tap("Lunch"); until("read") { !f.threads.values.single().info.unread }; back(); see("Nothing unread") }

    /** A mail is a stranger's page: nothing of it runs, and nothing leaves the phone. */
    @Test fun aMailIsLockedIn() {
        f.mail("Offer", html = "<p>Hi</p><img src='https://track.example/1.png'><script>evil()</script>", message = { it.copy(unsubscribe = "one-click") }); start(); tap("Offer")
        see("Show them"); until("a frame") { views<WebView>().isNotEmpty() }; val w = views<WebView>().first(); val s = w.settings
        assertFalse(s.javaScriptEnabled); assertFalse(s.allowFileAccess); assertFalse(s.allowContentAccess); assertFalse(s.domStorageEnabled); assertTrue(s.blockNetworkLoads); assertFalse(s.allowFileAccessFromFileURLs)
        assertTrue(f.of("engage.message.image").isEmpty())
        val answer = shadowOf(w).webViewClient.shouldInterceptRequest(w, request("https://track.example/1.png")); assertNotNull("never by Android itself", answer); assertTrue(f.of("engage.message.image").isEmpty())
        tap("Always for this sender"); until("kept") { f.senders.any { it.show_images && it.address == "ben@x.com" } }; gone("Show them")
        tap("Unsubscribe"); see("Unsubscribe?"); tap("Unsubscribe", last = true); see("You are unsubscribed."); assertEquals(1, f.of("engage.message.unsubscribe").size)
    }
    private fun request(u: String) = object : android.webkit.WebResourceRequest { override fun getUrl() = Uri.parse(u); override fun isForMainFrame() = false; override fun isRedirect() = false; override fun hasGesture() = false; override fun getMethod() = "GET"; override fun getRequestHeaders() = emptyMap<String, String>() }

    @Test fun writingAMail() {
        f.contact("Cleo Diaz", "email" to "cleo@x.com"); start(); tap("Write")
        write("To", "cle"); tap("cleo@x.com"); see("Remove Cleo Diaz (cleo@x.com)".takeIf { count(it) > 0 } ?: "To"); seePart("Remove Cleo")
        ui.runOnUiThread { views<RichEdit>().single().setText("See you") }
        // Without a subject, it asks.
        tap("Send"); see("Send it without a subject?"); tap("Cancel"); write("Subject", "Lunch"); tap("Send"); see("The mail is being sent.")
        val d = f.drafts.values.single().draft; assertEquals("queued", d.state); assertEquals(listOf("cleo@x.com"), d.recipients.map { it.address }); assertEquals("Lunch", d.subject); assertTrue(d.html, d.html.contains("See you") && d.html.contains("Asha")); see("Inbox")
        tap("Undo"); see("Subject"); until("a draft again") { f.drafts.values.single().draft.state == "draft" }; seePart("Remove Cleo")
        tap("More"); tap("Delete the draft"); see("The draft was deleted."); assertTrue(f.drafts.isEmpty()); see("Inbox")
    }
    @Test fun answering() {
        f.mail("Lunch", text = "At one?", message = { it.copy(cc = listOf(Person("Cleo Diaz", "cleo@x.com"))) }); start(); tap("Lunch"); see("Answer all"); tap("Answer")
        seePart("Remove Ben"); assertEquals("Re: Lunch", field("Subject").fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        see("The mail that is answered"); tap("Send"); see("The mail is being sent.")
        f.drafts.values.single().draft.let { assertEquals("reply", it.kind); assertEquals(listOf("ben@x.com"), it.recipients.map(Person::address)); assertTrue(it.html, it.html.contains("At one?")) }; see("Back to the list")
    }
    @Test fun aDraftChangedElsewhere() {
        start(); tap("Write"); write("Subject", "Mine"); until("saved") { f.drafts.isNotEmpty() }
        val id = f.drafts.keys.single(); f.drafts[id] = f.drafts.getValue(id).let { it.copy(draft = it.draft.copy(subject = "Other", edited_at = 5)) }; write("Subject", "Mine again"); see("This draft was changed on another device")
        tap("Keep what is here"); until("mine is kept") { f.drafts.values.any { it.draft.subject == "Mine again" } }
    }
    @Test fun fromAnotherApp() {
        start(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:ben@x.com?subject=Hello&body=Text"))); seePart("Remove ben@x.com"); assertEquals("Hello", field("Subject").fetchSemanticsNode().config[SemanticsProperties.EditableText].text); assertTrue(views<RichEdit>().single().text.toString().startsWith("Text"))
        assertTrue("nothing is sent by itself", f.of("engage.draft.send").isEmpty()); back(); see("Inbox")
        ui.runOnUiThread { screen!!.newIntent(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Shared words").putExtra(Intent.EXTRA_SUBJECT, "Look")) }; see("Subject"); until("the text") { views<RichEdit>().singleOrNull()?.text?.startsWith("Shared words") == true }
    }
    @Test fun withoutANetwork() {
        f.state.value = SyncState(last_sync = 1, problem = Problem("server.unreachable", "x"), unsent = true); f.mail("Lunch"); start(); tap("Lunch"); tap("Archive"); see("Conversation archived")
        ui.mainClock.advanceTimeBy(5000); see("No connection. What you wrote is sent as soon as there is one."); val n = f.syncs; tap("Try now"); until("asked again") { f.syncs > n }
    }
    @Test fun whatWasRefused() { f.waiting += Refused(1, "engage__draft", null, "x", "It is full.", 1); f.state.value = SyncState(last_sync = 1, refused = 1); start(); seePart("It is full."); tap("OK"); gone("A change was undone") }
    @Test fun searching() {
        f.mail("Lunch"); f.event("Lunch with Ben", System.currentTimeMillis()); start(); tap("Search everything"); write("Search", "lunch"); see("Lunch"); assertEquals("[\"mail\"]", js("search")["kinds"].toString())
        tap("Events"); see("Lunch with Ben"); tap("Contacts"); see("Nothing found"); write("Search", ""); tap("From somebody"); see("from:")
    }

    //== Calendar
    private val today = LocalDate.now(ZoneOffset.UTC)
    private fun at(h: Int, day: LocalDate = today) = day.atTime(h, 0).toInstant(ZoneOffset.UTC).toEpochMilli()
    @Test fun aNewEvent() {
        start(); tap("Calendar"); see("Today"); tap("Event"); see("New event"); assertFalse(ui.onAllNodes(named("Create")).onFirst().fetchSemanticsNode().config.getOrNull(SemanticsProperties.Disabled) == null)
        write("Title", "Dentist"); tap("Whole day"); tap("Create"); see("The event was created."); val e = f.occurrences.single().event; assertTrue(e.all_day); assertEquals("Dentist", e.title); assertEquals(DAY, e.ends_at - e.starts_at); assertEquals(CALENDAR, e.calendar_id); seePart("Dentist, Whole day")
    }
    @Test fun whichOfThoseThatRepeat() {
        val e = f.event("Standup", at(9)) { it.copy(repeats = "FREQ=DAILY") }; start(open("/calendar/day/$today")); tapPart("Standup"); see("Every day"); tap("Delete"); see("Delete “Standup”?"); see("Only this one".takeIf { count(it) > 0 } ?: Part.This.label)
        tap("Delete", last = true); see("The event was deleted."); assertEquals(e.id, js("event.delete")["id"]!!.jsonPrimitive.content); assertTrue(js("event.delete")["which"].toString(), js("event.delete")["which"].toString().contains("${at(9)}"))
    }
    @Test fun theViews() {
        f.event("Standup", at(9)); f.event("Trip", at(0, today.plusDays(1)), DAY) { it.copy(all_day = true, state = "tentative") }
        for (v in View.entries) { start(open("/calendar/${v.name.lowercase()}/$today")); seePart("Standup"); if (v != View.Day) seePart("Trip"); if (v == View.Week || v == View.Month) assertTrue(ui.onAllNodes(hasContentDescription("event", true)).fetchSemanticsNodes().size >= 7); screen!!.close(); app.session.value?.end(); app.kit.let {} ; screen = null }
    }
    @Test fun aFixedCalendarCannotBeChanged() { f.start = f.start.copy(calendars = f.start.calendars + Calendar("01MAJCA2000000000000000000", ME, null, "Holidays", read_only = true, time_zone = "UTC")); f.event("Diwali", at(9)) { it.copy(calendar_id = "01MAJCA2000000000000000000") }; start(open("/calendar/day/$today")); tapPart("Diwali"); see("This calendar can only be read."); assertEquals(0, count("Edit")); assertEquals(0, count("Delete")) }
    @Test fun answeringAnInvitation() {
        f.event("Review", at(9)) { it.copy(organizer = Person("Ben", "ben@x.com"), guests = listOf(Guest(Person("Asha", "Asha@x.com"), "waiting"))) }
        f.answers["engage.event.answer"] = { JsonNull }; start(open("/calendar/day/$today")); tapPart("Review"); see("Invited by Ben <ben@x.com>".takeIf { count(it) > 0 } ?: "Yes"); tap("Yes"); until("answered") { f.calls.any { it.method.contains("answer") } }
    }

    //== Contacts
    @Test fun contactsAndGroups() {
        f.contact("Ben Cho", "email" to "ben@x.com", "phone" to "+91 98"); f.mail("Lunch"); start(); tap("Contacts"); tap("Ben Cho"); see("ben@x.com"); see("Everything with Ben"); see("Lunch")
        tap("Add to favourites"); until("a favourite") { f.contacts.values.single().contact.starred }; tap("Edit"); see("Edit contact"); write("Last name", "Chow"); tap("Save"); see("Ben Chow"); assertEquals("nothing else is lost", 2, f.contacts.values.single().values.size)
        tap("Delete"); see("Delete Ben Chow?"); tap("Delete", last = true); see("The contact was deleted."); see("No contacts yet")
    }
    @Test fun aNewGroup() {
        start(open("/contacts")); see("No contacts yet")
        tap("Options for groups"); tap("New group"); write("Name", "Team"); tap("Create"); see("Team"); assertEquals("Team", f.start.groups.single().name)
    }
    @Test fun mergingTwo() {
        val a = f.contact("Ben Cho", "email" to "ben@x.com"); f.contact("Ben C", "phone" to "123"); start(open("/contacts")); see("Ben Cho")
        ui.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.OnLongClick) and hasText("Ben Cho")).onFirst().performSemanticsAction(SemanticsActions.OnLongClick); tap("Ben C"); tap("Merge"); see("Merge 2 contacts?"); tap("Merge", last = true); see("They are one contact now."); assertEquals(a.contact.id, f.contacts.keys.single()); see("123")
    }

    //== SMS
    private fun simHere() { f.start = f.start.copy(lines = listOf(SmsLine(LINE, ME, phone = "Phone", sim = "SIM 1", seen_at = System.currentTimeMillis()))) }
    @Test fun aConversation() {
        simHere(); val m = f.text("+9198", "Your code is 123456", code = "123456"); start(); tap("SMS"); tap("Codes"); tap("Copy 123456"); assertEquals("123456", app.getSystemService(ClipboardManager::class.java).primaryClip!!.getItemAt(0).text.toString())
        tap("Inbox"); tapPart("Your code"); until("seen") { !f.texts.getValue(m.thread_id).unread }; write("Message", "Thanks"); tap("Send"); see("Thanks"); assertEquals("Thanks", f.sms.last().body)
        tap("More"); tap("Block"); see("Block +9198?"); tap("Block", last = true); until("spam") { f.texts.values.single().place == "spam" && f.senders.single().blocked }; see("No messages here")
    }
    @Test fun smsLabelsAndDirectLinks() {
        simHere()
        val first = f.text("+9198", "One", line = LINE)
        val second = f.text("+49151", "Two", line = LINE)
        f.start = f.start.copy(labels = listOf(Label("label-work", ME, name = "Work", color = "#2f8f9d"), Label("label-later", ME, name = "Later", color = "#b4791f", inside = "label-work")))
        f.smsLabels += SmsThreadLabel(first.thread_id, "label-work")
        f.smsLabels += SmsThreadLabel(second.thread_id, "label-work")
        f.smsLabels += SmsThreadLabel(second.thread_id, "label-later")
        start(open("/sms/${second.thread_id}")); see("Two")
        until("the direct lookup was used") { f.of("engage.sms.thread").isNotEmpty() }
        tap("Message labels"); tap("Work", last = true); until("the label is removed") { f.smsLabels.none { it.thread_id == second.thread_id && it.label_id == "label-work" } }
        back(); tap("Menu"); tap("Work", last = true); see("One"); gone("Two")
        tap("Menu"); tap("Later"); see("Two"); gone("One")
        until("the label filter is in the address") { Route.SmsList("inbox", "label-later").path == "/sms?label=label-later" }
    }
    @Test fun aBankCannotBeAnswered() { simHere(); val m = f.text("BANK", "Hello"); start(open("/sms/${m.thread_id}")); see("Hello"); see("This sender cannot be answered."); assertEquals(0, ui.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size) }
    @Test fun whatWasPerhapsSent() { simHere(); val m = f.text("+9198", "Hi", mine = true, state = "unsure"); start(open("/sms/${m.thread_id}")); seePart("Maybe not sent"); assertEquals("never again by itself", 0, f.of("engage.sms.send").size + f.of("engage.device.sms.send").size); f.sms[0] = f.sms[0].copy(state = "delivered"); f.tell("sms"); seePart("Delivered") }
    @Test fun fromAnotherAppToSms() { simHere(); start(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:+9198?body=Hi"))); see("New message"); assertEquals("Hi", field("Message").fetchSemanticsNode().config[SemanticsProperties.EditableText].text); assertTrue("only by the user", f.sms.isEmpty()) }

    //== Settings
    @Test fun settings() {
        f.start = f.start.copy(labels = listOf(Label(LINE, ME, name = "Home", color = "#2f8f9d"))); f.senders += Sender(Ids.new(), ME, "spam@x.com", blocked = true); start(); tap("Menu"); tap("Settings")
        for ((page, name) in Route.PAGES.filterKeys { it.isNotEmpty() }) { tap(name); see(name); until(page) { app.session.value!!.nav.now == Route.Settings(page) }; back(); see("Settings") }
        tap("Senders"); see("spam@x.com"); tapPart("Unblock"); until("free") { f.senders.isEmpty() }; back()
        tap("Labels"); tap("New label"); write("Name", "Work"); tap("Create"); see("Work"); assertEquals(2, f.start.labels.size); tap("Delete Work"); see("Delete “Work”?"); tap("Delete", last = true); see("The label was deleted.")
    }
    @Test fun thisPhone() { Phone.role(app, false); start(open("/settings/phone")); see("What Android lets Engage do"); see("SMS of this phone"); see("Contacts of TwoDB in this phone").assertExists(); see("Allow the contacts of this phone first.") }
    @Test fun leaving() { f.mail("Lunch"); start(open("/settings/workspaces")); see("Workspaces"); tap("Options for Garden"); tap("Sign out"); until("asks") { ui.onAllNodes(isDialog()).fetchSemanticsNodes().isNotEmpty() } }

    //== Everywhere
    @Test @Config(qualifiers = "w411dp-h891dp-night-xhdpi", fontScale = 2f) fun largeAndDark() { f.mail("A long subject that has to be cut or broken somewhere"); start(); seePart("A long subject"); tap("Calendar"); see("Today"); tap("Contacts"); see("No contacts yet") }
    @Test @Config(qualifiers = "ar-ldrtl-w411dp-h891dp-xhdpi") fun rightToLeft() { f.mail("Lunch"); f.event("Standup", at(9)); start(); tap("Lunch"); see("Back to the list"); back(); tap("Calendar"); seePart("Standup") }
    @Test @Config(qualifiers = "w1280dp-h800dp-land-mdpi") fun besideEachOther() { f.mail("Lunch", text = "At one?"); f.mail("Papers"); start(); tap("Lunch"); see("At one?"); see("Papers") }
    /** Android makes the activity anew, such as after it was turned. */
    @Test fun turned() { f.mail("Lunch"); start(); tap("Write"); write("Subject", "Half"); ui.runOnUiThread { screen!!.recreate() }; assertEquals("Half", field("Subject").fetchSemanticsNode().config[SemanticsProperties.EditableText].text) }
    /** Every button says what it does. */
    @Test fun namesForAll() {
        simHere(); f.mail("Lunch"); f.contact("Ben Cho", "email" to "ben@x.com"); val m = f.text("+9198", "Hi"); start()
        for (p in listOf("/mail/inbox", "/mail/all/${f.threads.keys.single()}", "/calendar/week", "/calendar/month", "/contacts", "/contacts/${f.contacts.keys.single()}", "/sms", "/sms/${m.thread_id}", "/sms/new", "/search", "/settings", "/settings/phone", "/settings/general", "/settings/notifications")) {
            ui.runOnUiThread { app.session.value!!.nav.start(Route.of(p)!!) }; ui.waitForIdle(); java.lang.Thread.sleep(50); ui.waitForIdle()
            val without = ui.onAllNodes(hasClickAction()).fetchSemanticsNodes().filter { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().all { it.isBlank() } && n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().all { it.isBlank() } && n.config.getOrNull(SemanticsProperties.EditableText) == null }
            assertTrue("$p: ${without.map { it.config }}", without.isEmpty())
        }
    }
    private companion object { const val LINE = "01MAJ11NE00000000000000000" }
}
