package io.twodb.engage

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Editable
import android.text.Layout
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.LeadingMarginSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.text.style.URLSpan
import android.text.style.UnderlineSpan
import org.jsoup.nodes.Element
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode

/** What a line can be, besides plain text. */
enum class Block(val label: String) { Bullet("List"), Number("Numbered list"), Quote("Quote") }
enum class Style(val label: String) { Bold("Bold"), Italic("Italic"), Underline("Underline"), Strike("Strike through") }

/** Of one whole line. [Rich.tidy] keeps it that way while the user types. */
class BlockSpan(val block: Block, val number: Int, private val width: Int) : LeadingMarginSpan {
    override fun getLeadingMargin(first: Boolean) = width
    override fun drawLeadingMargin(c: Canvas, p: Paint, x: Int, dir: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, first: Boolean, layout: Layout?) {
        if (block == Block.Quote) { val old = p.color; p.color = p.color and 0xFFFFFF or 0x66000000; c.drawRect(minOf(x, x + dir * 4).toFloat(), top.toFloat(), maxOf(x, x + dir * 4).toFloat(), bottom.toFloat(), p); p.color = old; return }
        if (!first) return
        val mark = if (block == Block.Number) "$number." else "•"
        val gap = p.measureText(" ")
        c.drawText(mark, if (dir > 0) x + width - gap - p.measureText(mark) else x - width + gap, baseline.toFloat(), p)
    }
}

/** Formatted text in a field of Android, from and to the HTML of the editor on the web. */
object Rich {
    /** Of a margin, in pixels. Set once by the screen. */
    var margin = 48

    fun span(s: Style): Any = when (s) { Style.Bold -> StyleSpan(Typeface.BOLD); Style.Italic -> StyleSpan(Typeface.ITALIC); Style.Underline -> UnderlineSpan(); Style.Strike -> StrikethroughSpan() }
    private fun styleOf(x: Any): Style? = when (x) {
        is StyleSpan -> if (x.style == Typeface.BOLD) Style.Bold else if (x.style == Typeface.ITALIC) Style.Italic else null
        is StrikethroughSpan -> Style.Strike
        // The keyboard underlines a word while it is typed, with a class of its own.
        is UnderlineSpan -> if (x.javaClass == UnderlineSpan::class.java) Style.Underline else null
        else -> null
    }

    //== From HTML
    private val INLINE = mapOf("b" to Style.Bold, "strong" to Style.Bold, "i" to Style.Italic, "em" to Style.Italic, "u" to Style.Underline, "s" to Style.Strike, "del" to Style.Strike, "strike" to Style.Strike)
    private class No : Exception() { override fun fillInStackTrace() = this }
    /** Null if this editor cannot show all of it, such as a table or a list inside a list. Then it is kept as it is. */
    fun read(html: String): SpannableStringBuilder? {
        val out = SpannableStringBuilder()
        // Set when all of the text is there, as they would grow with what is added behind them.
        val later = mutableListOf<() -> Unit>()
        var first = true
        fun line(block: Block?, content: List<Node>) {
            if (!first) out.append('\n')
            first = false
            val at = out.length
            fun inline(n: Node, spans: List<() -> Any>) {
                when (n) {
                    is TextNode -> { val a = out.length; out.append(n.wholeText.replace('\n', ' ')); val b = out.length; if (b > a) later += { for (s in spans) out.setSpan(s(), a, b, Spanned.SPAN_EXCLUSIVE_INCLUSIVE) } }
                    is Element -> {
                        val style = INLINE[n.normalName()]
                        when {
                            style != null -> n.childNodes().forEach { inline(it, spans + { span(style) }) }
                            n.normalName() == "a" && n.hasAttr("href") -> { val href = n.attr("href"); n.childNodes().forEach { inline(it, spans + { URLSpan(href) }) } }
                            n.normalName() == "span" && n.attributes().isEmpty -> n.childNodes().forEach { inline(it, spans) }
                            n.normalName() == "br" -> { if (n.nextSibling() != null || n.previousSibling() != null) out.append('\n') }
                            else -> throw No()
                        }
                    }
                    else -> throw No()
                }
            }
            content.forEach { inline(it, emptyList()) }
            val end = out.length
            if (block != null) later += { mark(out, at, end, block) }
        }
        fun blocks(nodes: List<Node>, block: Block?) {
            var loose = mutableListOf<Node>()
            fun flush() { if (loose.any { it !is TextNode || !it.isBlank }) line(block, loose); loose = mutableListOf() }
            for (n in nodes) {
                val name = (n as? Element)?.normalName()
                when (name) {
                    "p", "div" -> { flush(); val e = n; if (e.attributes().any { it.key != "class" || it.value.isNotEmpty() }) throw No(); if (name == "div" && e.children().any { it.isBlock }) blocks(e.childNodes(), block) else line(block, e.childNodes()) }
                    "ul", "ol" -> { flush(); if (block != null) throw No(); for (li in n.childNodes()) { if (li is TextNode && li.isBlank) continue; if ((li as? Element)?.normalName() != "li") throw No(); val inner = li.children().filter { it.isBlock }; if (inner.size > 1 || inner.any { it.normalName() != "p" }) throw No(); line(if (name == "ul") Block.Bullet else Block.Number, if (inner.isEmpty()) li.childNodes() else inner[0].childNodes()) } }
                    "blockquote" -> { flush(); if (block != null || n.children().any { it.normalName() in setOf("ul", "ol", "blockquote") }) throw No(); blocks(n.childNodes(), Block.Quote) }
                    else -> loose += n
                }
            }
            flush()
        }
        return try { blocks(fragment(html).body().childNodes(), null); later.forEach { it() }; tidy(out); out } catch (_: No) { null }
    }

    //== To HTML
    fun html(t: Spanned): String {
        if (t.isBlank()) return ""
        val out = StringBuilder()
        var open: Block? = null
        fun close() { when (open) { Block.Bullet -> out.append("</ul>"); Block.Number -> out.append("</ol>"); Block.Quote -> out.append("</blockquote>"); null -> {} }; open = null }
        for ((a, b) in lines(t)) {
            val block = blockAt(t, a, b)
            if (block != open) { close(); when (block) { Block.Bullet -> out.append("<ul>"); Block.Number -> out.append("<ol>"); Block.Quote -> out.append("<blockquote>"); null -> {} }; open = block }
            val item = block == Block.Bullet || block == Block.Number
            out.append(if (item) "<li><p>" else "<p>").append(inline(t, a, b)).append(if (item) "</p></li>" else "</p>")
        }
        close()
        return out.toString()
    }
    private fun inline(t: Spanned, a: Int, b: Int): String {
        val out = StringBuilder()
        var i = a
        while (i < b) {
            val next = t.nextSpanTransition(i, b, Any::class.java)
            val all = t.getSpans(i, next, Any::class.java).filter { t.getSpanStart(it) <= i && t.getSpanEnd(it) >= next && t.getSpanEnd(it) > t.getSpanStart(it) }
            val styles = Style.entries.filter { s -> all.any { styleOf(it) == s } }
            val link = all.filterIsInstance<URLSpan>().firstOrNull()?.url
            if (link != null) out.append("<a target=\"_blank\" rel=\"noopener noreferrer\" href=\"${escape(link)}\">")
            styles.forEach { out.append("<${TAGS[it]}>") }
            // Several spaces in a row would become one.
            out.append(escape(t.substring(i, next)).replace("  ", " &nbsp;"))
            styles.asReversed().forEach { out.append("</${TAGS[it]}>") }
            if (link != null) out.append("</a>")
            i = next
        }
        return out.toString()
    }
    private val TAGS = mapOf(Style.Bold to "strong", Style.Italic to "em", Style.Underline to "u", Style.Strike to "s")

    //== Changing
    fun lines(t: CharSequence): List<Pair<Int, Int>> { val out = mutableListOf<Pair<Int, Int>>(); var a = 0; while (true) { val b = t.indexOf('\n', a).let { if (it < 0) t.length else it }; out += a to b; if (b == t.length) return out; a = b + 1 } }
    private fun mark(t: Spannable, a: Int, b: Int, block: Block, number: Int = 1) = t.setSpan(BlockSpan(block, number, margin), a, b, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
    fun blockAt(t: Spanned, a: Int, b: Int): Block? = t.getSpans(a, b, BlockSpan::class.java).firstOrNull { t.getSpanStart(it) <= a && t.getSpanEnd(it) >= a }?.block

    /** After each change: one mark for each line, with its number. A line that was divided is two of the same kind. */
    fun tidy(t: Spannable) {
        val kinds = lines(t).map { (a, b) -> Triple(a, b, blockAt(t, a, b)) }
        val old = t.getSpans(0, t.length, BlockSpan::class.java)
        var n = 0
        val wanted = kinds.mapNotNull { (a, b, k) -> n = if (k == Block.Number) n + 1 else 0; k?.let { Triple(a to b, it, maxOf(n, 1)) } }
        if (old.size == wanted.size && old.map { Triple(t.getSpanStart(it) to t.getSpanEnd(it), it.block, it.number) }.toSet() == wanted.toSet()) return
        old.forEach(t::removeSpan)
        for ((at, k, number) in wanted) mark(t, at.first, at.second, k, number)
    }
    private fun touched(t: CharSequence, from: Int, to: Int) = lines(t).filter { (a, b) -> a <= to && b >= from }
    fun toggle(t: Spannable, from: Int, to: Int, block: Block) {
        val all = touched(t, from, to)
        val on = all.all { (a, b) -> blockAt(t, a, b) == block }
        for ((a, b) in all) { t.getSpans(a, b, BlockSpan::class.java).filter { t.getSpanStart(it) == a }.forEach(t::removeSpan); if (!on) mark(t, a, b, block) }
        tidy(t)
    }
    /** Enter in an empty line of a list ends the list. True if that was so. */
    fun endList(t: Editable, at: Int): Boolean {
        val (a, b) = touched(t, at, at).first()
        if (a != b || blockAt(t, a, b) == null) return false
        t.getSpans(a, b, BlockSpan::class.java).filter { t.getSpanStart(it) == a && t.getSpanEnd(it) == a }.forEach(t::removeSpan)
        tidy(t)
        return true
    }
    fun has(t: Spanned, from: Int, to: Int, s: Style): Boolean {
        if (from == to) return t.getSpans(from, to, Any::class.java).any { styleOf(it) == s && t.getSpanEnd(it) >= from && t.getSpanStart(it) < from }
        return (from until to).all { i -> t[i] == '\n' || t.getSpans(i, i + 1, Any::class.java).any { styleOf(it) == s } }
    }
    fun toggle(t: Spannable, from: Int, to: Int, s: Style) { if (has(t, from, to, s)) cut(t, from, to) { styleOf(it) == s } else t.setSpan(span(s), from, to, Spanned.SPAN_EXCLUSIVE_INCLUSIVE) }
    /** Takes away what [which] says between two places, and leaves it on both sides. */
    private fun cut(t: Spannable, from: Int, to: Int, which: (Any) -> Boolean) {
        for (x in t.getSpans(from, to, Any::class.java).filter(which)) {
            val (a, b) = t.getSpanStart(x) to t.getSpanEnd(x)
            if (a == b || b <= from || a >= to) continue
            t.removeSpan(x)
            fun again() = if (x is URLSpan) URLSpan(x.url) else span(styleOf(x)!!)
            if (a < from) t.setSpan(again(), a, from, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            if (b > to) t.setSpan(again(), to, b, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
        }
    }
    fun linkAt(t: Spanned, from: Int, to: Int): URLSpan? = t.getSpans(from, to, URLSpan::class.java).firstOrNull()
    /** An empty address takes the link away. */
    fun link(t: Editable, from: Int, to: Int, address: String) {
        val a = address.trim()
        val href = if (a.isEmpty() || Regex("^(https?://|mailto:|tel:)", RegexOption.IGNORE_CASE).containsMatchIn(a)) a else "https://$a"
        val old = linkAt(t, from, to)
        val (f, u) = if (old != null) minOf(from, t.getSpanStart(old)) to maxOf(to, t.getSpanEnd(old)) else from to to
        cut(t, f, u) { it is URLSpan }
        if (href.isEmpty()) return
        if (f == u) { t.insert(f, a); t.setSpan(URLSpan(href), f, f + a.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) } else t.setSpan(URLSpan(href), f, u, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    fun plain(t: Spannable, from: Int, to: Int) {
        cut(t, from, to) { styleOf(it) != null || it is URLSpan }
        for ((a, b) in touched(t, from, to)) t.getSpans(a, b, BlockSpan::class.java).filter { t.getSpanStart(it) == a }.forEach(t::removeSpan)
        tidy(t)
    }
    /** What is pasted keeps only what this editor can write. Everything else, such as colors, goes. */
    fun onlyKnown(t: Spannable) { for (x in t.getSpans(0, t.length, android.text.style.CharacterStyle::class.java)) if (styleOf(x) == null && x.javaClass != URLSpan::class.java && t.getSpanFlags(x) and Spanned.SPAN_COMPOSING == 0 && x.javaClass.name.startsWith("android.text.style")) if (x !is UnderlineSpan && x !is android.text.style.SuggestionSpan) t.removeSpan(x) }
}
