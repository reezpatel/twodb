package io.twodb.engage

import android.net.Uri
import android.text.SpannableStringBuilder
import android.webkit.WebResourceRequest
import android.webkit.WebView
import io.twodb.engage.ui.*
import io.twodb.kit.*
import org.jsoup.Jsoup
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** HTML of strangers, and the one that the user writes. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class HtmlTest {
    private fun page(html: String, fold: Boolean = false, internet: Boolean = false) = mailPage(html, fold, internet)
    private fun body(html: String, fold: Boolean = false, internet: Boolean = false) = Jsoup.parse(page(html, fold, internet).html).also { it.outputSettings().prettyPrint(false) }.body()

    @Test fun nothingOfAStrangerRuns() {
        val bad = """<script>x()</script><p onclick="x()" STYLE="color:red">Hi</p><iframe src=a></iframe><form action=/x><input name=a><button>b</button></form><svg onload=x()><a xlink:href="javascript:x()">s</a></svg><math><mi>x</mi></math><object data=x></object><base href="https://evil.example"><meta http-equiv=refresh content="0;url=https://evil.example"><link rel=stylesheet href=//evil.example><video src=x poster=y></video>
            <a href=" javascript:x()">j</a><a href="https://a.example" target=_top download ping="https://evil.example">ok</a><a href="data:text/html,x">d</a><a href="//evil.example">n</a><!--[if mso]><script>y()</script><![endif]--><div background="https://evil.example/a.png" is="x-y" srcdoc="z"></div>"""
        val b = body(bad)
        assertEquals("", b.select("script,iframe,form,input,button,svg,math,object,base,meta,link,video").toString())
        for (e in b.allElements) for (a in e.attributes()) assertFalse("$a", a.key.startsWith("on") || a.key in setOf("target", "download", "ping", "background", "is", "srcdoc", "action"))
        assertEquals(listOf("https://a.example"), b.select("a[href]").map { it.attr("href") }); assertEquals("color:red", b.selectFirst("p")!!.attr("style"))
        assertEquals("also after some text", "<p>Hi</p>", body("<p>Hi</p><script>x()</script><noscript>y</noscript>").html())
        val html = page(bad).html
        assertFalse(html.contains("evil.example") || html.contains("<!--") || html.contains("javascript"))
        val policy = Jsoup.parse(html).selectFirst("meta[http-equiv]")!!.attr("content")
        assertTrue(policy.startsWith("default-src 'none'; img-src data: https://pictures.invalid/;")); assertFalse(policy.contains("script"))
        assertTrue("the policy comes first", html.indexOf("http-equiv") < html.indexOf("<style"))
    }
    @Test fun picturesOnlyAsAllowed() {
        val html = """<img src="cid:a@b"><img src="https://x.example/p.gif"><img data-src="https://x.example/q.gif"><img src="data:image/png;base64,AAAA"><img src="file:///etc/passwd"><img src="data:image/svg+xml;base64,AAAA" srcset="https://x.example/r 2x"><img src="cid:a@b">"""
        val shut = page(html)
        assertEquals(listOf("cid:a@b"), shut.pictures); assertTrue(shut.waiting)
        fun srcs(p: MailPage) = Jsoup.parse(p.html).select("img").map { it.attr("src") }
        assertEquals(listOf(PICTURES + 0, "", "", "data:image/png;base64,AAAA", "", "", PICTURES + 0), srcs(shut))
        val open = page(html, internet = true)
        assertEquals(listOf("cid:a@b", "https://x.example/p.gif", "https://x.example/q.gif"), open.pictures); assertFalse(open.waiting); assertEquals(PICTURES + 2, srcs(open)[2])
        assertFalse("nothing is asked of the server of the picture", open.html.contains("x.example"))
    }
    @Test fun earlierTextIsFolded() {
        val b = body("""<p>Yes</p><div class="gmail_quote">On Monday<blockquote>Old</blockquote></div><p>-- </p>""", true)
        val box = b.selectFirst("details.fold")!!
        assertTrue(box.text().contains("Old") && box.text().contains("--")); assertFalse(box.hasAttr("open")); assertEquals("Yes", b.child(0).text())
        assertNull("nothing before it", body("<blockquote type=cite>All of it</blockquote>", true).selectFirst("details"))
        val below = body("<p>See</p><blockquote type=cite>Old</blockquote><p>My answer below</p>", true)
        assertFalse("an answer below stays seen", below.selectFirst("details")!!.text().contains("My answer")); assertNull(body("<p>A</p><div class=gmail_quote>B</div>").selectFirst("details"))
    }
    /** What the page asks for is answered by the app, or not at all. */
    @Test fun theFrameNeverGoesToTheNetwork() {
        val asked = mutableListOf<String>(); val opened = mutableListOf<String>()
        val c = FrameClient("<p>page", listOf("cid:a", "cid:page", "cid:none"), { a -> asked += a; when (a) { "cid:a" -> Picture("image/png", byteArrayOf(1, 2)); "cid:page" -> Picture("text/html", byteArrayOf(1)); else -> null } }, { opened += it })
        class Ask(val u: String, val pressed: Boolean = true, val main: Boolean = true) : WebResourceRequest { override fun getUrl(): Uri = Uri.parse(u); override fun isForMainFrame() = main; override fun isRedirect() = false; override fun hasGesture() = pressed; override fun getMethod() = "GET"; override fun getRequestHeaders() = emptyMap<String, String>() }
        c.shouldInterceptRequest(null, Ask(PICTURES + 0, main = false)).run { assertEquals("image/png" to 200, mimeType to statusCode); assertArrayEquals(byteArrayOf(1, 2), data.readBytes()) }
        for (u in listOf(PICTURES + 1, PICTURES + 2, PICTURES + 3, PICTURES + -1, PICTURES + "x", "https://evil.example/", "file:///data/x", "http://pictures.invalid/0")) c.shouldInterceptRequest(null, Ask(u, main = false)).run { assertEquals(u, 404, statusCode); assertEquals(0, data.available()) }
        // Android asks for the page like for anything else, and an error instead of it is all one would see.
        for (u in listOf("data:text/html;charset=utf-8;base64,", "about:blank", "https://evil.example/")) c.shouldInterceptRequest(null, Ask(u)).run { assertEquals(u, "<p>page", String(data.readBytes())); assertEquals("text/html", mimeType) }
        assertEquals(listOf("cid:a", "cid:page", "cid:none"), asked)
        for ((u, ok) in listOf("https://a.example/" to true, "mailto:a@x.com" to true, "tel:1" to true, "intent://x#Intent;end" to false, "javascript:x" to false, "file:///x" to false, "content://x" to false)) { opened.clear(); assertTrue("never in the frame", c.shouldOverrideUrlLoading(null, Ask(u))); assertEquals(if (ok) listOf(u) else emptyList<String>(), opened) }
        opened.clear(); c.shouldOverrideUrlLoading(null, Ask("https://a.example/", pressed = false)); c.shouldOverrideUrlLoading(null, Ask("https://a.example/", main = false)); assertTrue(opened.isEmpty())
        val v: WebView = FrameView(RuntimeEnvironment.getApplication())
        v.settings.run { assertFalse(javaScriptEnabled); assertFalse(allowFileAccess); assertFalse(allowContentAccess); assertFalse(domStorageEnabled) }
    }

    //== Drafts
    @Test fun theThreePartsOfADraft() {
        val p = Parts("<p>Hi</p>", "<p>Asha</p>", "<div>On</div><blockquote type=\"cite\"><p>Old</p></blockquote>")
        assertEquals(p, Parts.of(p.html)); assertEquals(Parts("<p>x</p>"), Parts.of("<p>x</p>")); assertEquals("", Parts().html)
        assertTrue(isEmptyHtml("<p><br></p><p>&nbsp;</p>")); assertFalse(isEmptyHtml("<p><img src=x></p>")); assertFalse(isEmptyHtml("<p>a</p>"))
        assertEquals("<p>a &lt;b&gt;</p><p></p><p>c</p>", textToHtml("a <b>\n\nc")); assertEquals("a b", plainText("<p>a</p><p>b</p>"))
    }
    private val start = Overview(accounts = listOf(Account("a", address = "me@x.com", name = "Me", signature = "<p>Me</p>"), Account("b", address = "two@x.com", name = "Two", signature = "<p>Two</p>")), identities = listOf(Identity("b", "i", "info@x.com", "Info", "<p>Info</p>")), preference = Preference("p", default_account = "a", time_zone = "UTC"))
    @Test fun answering() {
        val m = Message("m", account_id = "b", sender = Person("Ben <x>", "ben@x.com"), recipients = listOf(Person("", "info@x.com"), Person("", "c@x.com")), subject = "re: Plan", at = 5)
        val b = Body("m", text = "t", html = """<p>Old</p><img data-src="cid:pic"><img data-src="https://x.example/a">""")
        val files = listOf(Attachment("m", "1", "p.png", "image/png", 1, "<pic>"), Attachment("m", "2", "a.pdf", "application/pdf", 2), Attachment("other", "3"))
        val one = answerDraft("one", m, b, files, start, "u") { "at $it" }!!
        assertEquals(listOf("b", "i", "m", "reply", "re: Plan"), one.draft.run { listOf(account_id, identity_id, about, kind, subject) }); assertEquals(listOf("ben@x.com"), one.draft.recipients.map { it.address }); assertTrue(one.draft.cc.isEmpty())
        val parts = Parts.of(one.draft.html); assertEquals("" to "<p>Info</p>", parts.text to parts.signature); assertTrue(parts.quote, parts.quote.startsWith("<div>On at 5, Ben &lt;x&gt; wrote:</div><blockquote type=\"cite\"><p>Old</p><img src=\"cid:pic\">"))
        assertEquals("only pictures inside of it come along", listOf("1" to "<pic>"), one.copies.map { it.copy_of to it.content_id })
        assertEquals(listOf("c@x.com"), answerDraft("all", m, b, files, start, "u") { "" }!!.draft.cc.map { it.address })
        val f = answerDraft("forward", m, b, files, start, "u") { "" }!!
        assertEquals("Fwd: re: Plan" to 0, f.draft.subject to f.draft.recipients.size); assertEquals(listOf("1", "2"), f.copies.map { it.copy_of }); assertTrue(f.draft.html.contains("Forwarded mail"))
        assertNull(answerDraft("one", m, b, files, Overview(), "u") { "" }); assertEquals("a", blankDraft(start, "u")!!.account_id)
        assertTrue("text without html is quoted as text", answerDraft("one", m, Body("m", text = "a <b>"), files, start, "u") { "" }!!.draft.html.contains("<p>a &lt;b&gt;</p>"))
    }

    //== The editor
    private fun read(h: String) = Rich.read(h)!!
    @Test fun whatIsWrittenStaysTheSame() {
        for (h in listOf("<p>Hi</p>", "<p>a <strong>b</strong> c</p>", "<p><strong><em>x</em></strong></p>", "<ul><li><p>a</p></li><li><p>b</p></li></ul>", "<ol><li><p>a</p></li></ol><p>x</p>", "<blockquote><p>q</p><p>r</p></blockquote>", "<p><a href=\"https://a.example/?a=1&amp;b=2\">l</a></p>", "<p><u>u</u> <s>s</s></p>")) {
            val once = Rich.html(read(h))
            assertEquals("again the same: $h", once, Rich.html(read(once))); assertEquals(Jsoup.parse(h).text(), Jsoup.parse(once).text())
            for (tag in listOf("ul", "ol", "li", "blockquote", "a", "u", "s", "strong", "em")) assertEquals("$tag in $once", Jsoup.parse(h).select(tag).eachText(), Jsoup.parse(once).select(tag).eachText())
        }
        for (h in listOf("<table><tr><td>a</td></tr></table>", "<p><img src=\"cid:x\"></p>")) assertNull("kept as it is: $h", Rich.read(h))
    }
    @Test fun formatting() {
        val t = SpannableStringBuilder(read("<p>one two</p>"))
        Rich.toggle(t, 4, 7, Style.Bold); assertTrue(Rich.has(t, 4, 7, Style.Bold)); assertFalse(Rich.has(t, 0, 7, Style.Bold)); assertTrue(Rich.html(t).contains("one <"))
        Rich.toggle(t, 5, 6, Style.Bold); assertTrue(Rich.has(t, 4, 5, Style.Bold)); assertFalse(Rich.has(t, 5, 6, Style.Bold)); assertTrue(Rich.has(t, 6, 7, Style.Bold))
        val l = SpannableStringBuilder("a\nb\nc")
        Rich.toggle(l, 0, 3, Block.Bullet); assertEquals(Block.Bullet to Block.Bullet, Rich.blockAt(l, 0, 1) to Rich.blockAt(l, 2, 3)); assertNull(Rich.blockAt(l, 4, 5))
        assertEquals(2, Jsoup.parse(Rich.html(l)).select("li").size); Rich.toggle(l, 0, 3, Block.Bullet); assertEquals(0, Jsoup.parse(Rich.html(l)).select("li").size)
        val k = SpannableStringBuilder("see here"); Rich.link(k, 4, 8, "https://a.example"); assertEquals("https://a.example", Jsoup.parse(Rich.html(k)).selectFirst("a")!!.attr("href"))
        assertEquals("<p>a &lt;script&gt;</p>", Rich.html(SpannableStringBuilder("a <script>")))
    }
}
