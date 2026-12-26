package io.twodb.engage

import org.jsoup.Jsoup
import org.jsoup.nodes.Comment
import org.jsoup.nodes.DataNode
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element
import org.jsoup.nodes.Entities
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode
import org.jsoup.select.NodeTraversor
import org.jsoup.select.NodeVisitor

/*
 * How HTML of strangers is shown:
 *
 * 1. The server has cleaned it. Here it is cleaned a second time, by a parser that runs and loads nothing.
 * 2. It is shown in a WebView without JavaScript, files or network, see `MailFrame`. Every request of it is answered by the app itself.
 * 3. A policy in the page allows styles and the pictures that the app gives, and nothing else.
 */
/** Where the pictures of a mail are. No such server can exist. */
const val PICTURES = "https://pictures.invalid/"
private const val POLICY = "default-src 'none'; img-src data: $PICTURES; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
private const val STYLE = """
html{color-scheme:light;background:#fff;overflow-x:auto}
body{margin:0!important;padding:12px;font:16px/1.5 sans-serif;color:#18181b;background:#fff;overflow-wrap:anywhere;position:static!important;height:auto!important;min-height:0!important}
img{max-width:100%;height:auto}
img[data-src]{display:inline-block;min-width:16px;min-height:16px;background:#f4f4f5;outline:1px dashed #d4d4d8}
a{color:#3b55b5}
pre{white-space:pre-wrap}
blockquote{margin:0 0 0 4px;padding-left:12px;border-left:2px solid #d4d4d8}
details.fold>summary{display:inline-block;list-style:none;margin:8px 0;padding:12px 16px;border-radius:8px;background:#e4e4e7;color:#52525b;font:12px/18px sans-serif}
details.fold>summary::-webkit-details-marker{display:none}"""

private const val DANGEROUS = "script,style[src],iframe,frame,frameset,object,embed,applet,form,input,button,textarea,select,meta,base,link,noscript,template,portal,audio,video,source,track,svg,math"
/** Where the text of an earlier mail begins, as the usual programs mark it. */
private const val QUOTES = "blockquote[type=cite],div.gmail_quote,div.gmail_quote_container,div.yahoo_quoted,div.engage_quote,#appendonsend,#divRplyFwdMsg,div.moz-cite-prefix,body>blockquote:last-child"
private val NEEDS_ADDRESS = setOf("href", "src", "srcset", "data-src", "background", "poster", "action", "formaction", "xlink:href", "ping", "lowsrc", "dynsrc", "longdesc", "cite", "data", "codebase")
private val DATA = Regex("^data:image/(png|jpe?g|gif|webp);base64,", RegexOption.IGNORE_CASE)
private val WEB = Regex("^https?:", RegexOption.IGNORE_CASE)
private val LINK = Regex("^(https?:|mailto:|tel:)", RegexOption.IGNORE_CASE)

/** A page for the frame, and the addresses of its pictures: the one at `n` is asked for as `PICTURES` with `n` behind it. */
data class MailPage(val html: String, val pictures: List<String>, /** Some are on the internet, and not shown. */ val waiting: Boolean)

/** [internet]: whether pictures from the internet are shown. Those that came with the mail always are. */
fun mailPage(html: String, fold: Boolean, internet: Boolean, title: String = "Mail"): MailPage {
    val d = Jsoup.parse(html)
    d.select(DANGEROUS).remove()
    removeComments(d)
    val pictures = LinkedHashMap<String, Int>()
    var waiting = false
    for (e in d.allElements) {
        for (a in e.attributes().toList()) {
            val name = a.key.lowercase()
            val wanted = name == "href" && e.normalName() == "a" || name == "data-src" || name == "src" && e.normalName() == "img"
            if (name.startsWith("on") || name in setOf("srcdoc", "autofocus", "is", "slot") || name in NEEDS_ADDRESS && !wanted) e.removeAttr(a.key)
        }
        if (e.normalName() == "img") {
            val (src, later) = e.attr("src") to e.attr("data-src")
            if (!DATA.containsMatchIn(src)) e.removeAttr("src")
            val at = later.ifEmpty { src }
            val web = WEB.containsMatchIn(at)
            when {
                e.hasAttr("src") -> e.removeAttr("data-src")
                DATA.containsMatchIn(at) -> { e.attr("src", at); e.removeAttr("data-src") }
                at.startsWith("cid:", ignoreCase = true) || web && internet -> { e.attr("src", PICTURES + pictures.getOrPut(at) { pictures.size }); e.removeAttr("data-src") }
                web -> { e.attr("data-src", at); waiting = true }
                else -> e.removeAttr("data-src")
            }
        }
        if (e.normalName() == "a") {
            val href = e.attr("href").trim()
            e.removeAttr("download"); e.removeAttr("target")
            if (LINK.containsMatchIn(href)) e.attr("href", href) else e.removeAttr("href")
        }
    }
    if (fold) foldQuote(d)
    val page = Document.createShell("")
    page.head().appendElement("meta").attr("http-equiv", "Content-Security-Policy").attr("content", POLICY)
    page.head().appendElement("meta").attr("name", "viewport").attr("content", "width=device-width")
    page.head().appendElement("title").text(title)
    page.head().appendElement("style").appendChild(DataNode(STYLE))
    // Styles of the mail; they can only be seen inside the frame. None can end the element early, as the parser has read it.
    for (s in d.head().select("style")) page.head().appendChild(s.clone())
    for (a in listOf("style", "bgcolor", "dir", "class")) if (d.body().hasAttr(a)) page.body().attr(a, d.body().attr(a))
    for (n in d.body().childNodes().toList()) page.body().appendChild(n)
    page.outputSettings().prettyPrint(false)
    return MailPage("<!doctype html>" + page.selectFirst("html")!!.outerHtml(), pictures.keys.toList(), waiting)
}
/** Text that is written out and read again can become something else; comments are how that is usually done. */
private fun removeComments(d: Document) {
    val found = mutableListOf<Node>()
    NodeTraversor.traverse(NodeVisitor { n, _ -> if (n is Comment) found += n }, d)
    found.forEach(Node::remove)
}
/** Hides the text of earlier mails behind a button that needs no script. */
private fun foldQuote(d: Document) {
    val quote = d.body().selectFirst(QUOTES) ?: return
    // If there is nothing before it, the quote is what the mail is about.
    if (textBefore(d.body(), quote).isBlank()) return
    val rest = generateSequence(quote.nextSibling()) { it.nextSibling() }.toList()
    val box = Element("details").addClass("fold")
    // With what follows it, unless somebody wrote below the quote.
    val answered = quote.normalName() == "blockquote" && rest.any { (it as? Element)?.text()?.isNotBlank() ?: (it as? TextNode)?.isBlank?.not() ?: false }
    quote.before(box)
    box.appendElement("summary").attr("aria-label", "Show earlier text").attr("title", "Show earlier text").text("•••")
    box.appendChild(quote)
    if (!answered) rest.forEach(box::appendChild)
}
private fun textBefore(from: Element, until: Element): String {
    val out = StringBuilder()
    fun walk(n: Node): Boolean {
        if (n === until) return false
        if (n is TextNode) out.append(n.wholeText)
        return n.childNodes().all(::walk)
    }
    walk(from)
    return out.toString()
}

//== Drafts
/** The HTML of a draft has three parts: what the user writes, the signature, and the mail it answers. Only the first one is in the editor, so the other two keep their look, and the signature changes with the sender. */
data class Parts(val text: String = "", val signature: String = "", val quote: String = "") {
    val html get() = text + (if (signature.isEmpty()) "" else "<div class=\"$SIGNATURE\">$signature</div>") + if (quote.isEmpty()) "" else "<div class=\"$QUOTE\">$quote</div>"
    companion object {
        private const val SIGNATURE = "engage_signature"
        private const val QUOTE = "engage_quote"
        fun of(html: String): Parts {
            val d = fragment(html)
            fun take(name: String): String { val e = d.body().children().firstOrNull { it.hasClass(name) } ?: return ""; return e.html().also { e.remove() } }
            val (quote, signature) = take(QUOTE) to take(SIGNATURE)
            return Parts(d.body().html(), signature, quote)
        }
    }
}
internal fun fragment(html: String): Document = Jsoup.parseBodyFragment(html).also { it.outputSettings().prettyPrint(false) }
fun escape(text: String): String = Entities.escape(text).replace("\"", "&quot;")
fun textToHtml(text: String): String = if (text.isEmpty()) "" else text.split('\n').joinToString("") { "<p>${escape(it)}</p>" }
fun isEmptyHtml(html: String): Boolean = html.replace(Regex("<(?!img)[^>]*>|&nbsp;|\\s", RegexOption.IGNORE_CASE), "").isEmpty()

/** The mail that is answered or forwarded, with a line about it. Pictures get their address back. */
fun quote(head: String, body: Body?, forward: Boolean): String {
    val inner = body?.html?.takeIf { it.isNotEmpty() }?.let { html ->
        val d = fragment(html)
        for (i in d.select("img[data-src]")) { i.attr("src", i.attr("data-src")); i.removeAttr("data-src") }
        d.body().html()
    } ?: textToHtml(body?.text.orEmpty())
    return "<div>$head</div>" + if (forward) inner else "<blockquote type=\"cite\">$inner</blockquote>"
}
/** The pictures inside a mail that a quote still shows. */
fun contentIds(html: String): List<String> = Regex("\\bsrc=\"cid:([^\"]+)\"", RegexOption.IGNORE_CASE).findAll(html).map { it.groupValues[1] }.toList()
fun plainId(contentId: String) = contentId.removePrefix("<").removeSuffix(">")

/** What an answer begins with, by the same rules as on the web. [full] makes a time readable. */
data class NewDraft(val draft: Draft, val copies: List<DraftFile> = emptyList())
fun answerDraft(kind: String, m: Message, body: Body?, attachments: List<Attachment>, start: Overview, me: String, full: (Long) -> String): NewDraft? {
    val base = blankDraft(start, me) ?: return null
    val forward = kind == "forward"
    fun line(word: String, people: List<Person>) = if (people.isEmpty()) "" else "<br>$word: ${escape(people.joinToString(", ", transform = ::wholeName))}"
    val head = if (forward) "---------- Forwarded mail ----------<br>From: ${escape(wholeName(m.sender))}<br>Date: ${escape(full(m.at))}<br>Subject: ${escape(m.subject)}${line("To", m.recipients)}${line("Cc", m.cc)}"
    else "On ${escape(full(m.at))}, ${escape(nameOf(m.sender))} wrote:"
    val text = quote(head, body, forward)
    val ids = contentIds(text)
    fun inside(a: Attachment) = a.content_id != null && plainId(a.content_id) in ids
    val identity = sentTo(m, start.identities)
    val account = start.accounts.firstOrNull { it.id == m.account_id }
    val to = if (forward) Answer(emptyList(), emptyList()) else answerTo(m, kind == "all", start.mine)
    val same = Regex(if (forward) "^\\s*(fwd?|wg)\\s*:" else "^\\s*(re|aw)\\s*:", RegexOption.IGNORE_CASE).containsMatchIn(m.subject)
    val draft = base.copy(
        account_id = account?.id ?: base.account_id, identity_id = identity?.id, about = m.id, kind = if (forward) "forward" else "reply", recipients = to.recipients, cc = to.cc, subject = if (same) m.subject else "${if (forward) "Fwd" else "Re"}: ${m.subject}",
        html = Parts(signature = identity?.signature ?: account?.signature.orEmpty(), quote = text).html,
    )
    return NewDraft(draft, attachments.filter { it.message_id == m.id && (forward || inside(it)) }.map { a -> DraftFile(draft.id, io.twodb.kit.Ids.new(), a.name, a.kind, a.size, a.content_id.takeIf { inside(a) }, null, a.id) })
}
/** Null: there is no account to send with. */
fun blankDraft(start: Overview, me: String, s: Start = Start()): Draft? {
    val account = start.accounts.firstOrNull { it.id == start.preference?.default_account } ?: start.accounts.firstOrNull() ?: return null
    return Draft(io.twodb.kit.Ids.new(), me, account.id, recipients = s.recipients, cc = s.cc, bcc = s.bcc, subject = s.subject, html = Parts(textToHtml(s.text), account.signature).html)
}
