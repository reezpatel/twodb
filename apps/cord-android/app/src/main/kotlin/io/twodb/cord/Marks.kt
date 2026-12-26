package io.twodb.cord

import org.commonmark.ext.autolink.AutolinkExtension
import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.node.*
import org.commonmark.parser.IncludeSourceSpans
import org.commonmark.parser.Parser

/** What Markdown a chat knows, see `Markdown` with `dialect="chat"` in blocks: bold, italic, strike, code, lists and links. All else stays as it was typed. */
sealed interface Mark {
    data class Plain(val text: String) : Mark
    data class Bold(val of: List<Mark>) : Mark
    data class Italic(val of: List<Mark>) : Mark
    data class Strike(val of: List<Mark>) : Mark
    data class Code(val text: String) : Mark
    data class To(val address: String, val of: List<Mark>) : Mark
    /** An id, or `all`. */
    data class At(val id: String) : Mark
}
sealed interface Part {
    data class Words(val of: List<Mark>) : Part
    data class Block(val text: String) : Part
    /** [first] is the number of the first one, or null for points. */
    data class Points(val first: Int?, val each: List<Point>) : Part
}
data class Point(val done: Boolean?, val of: List<Part>)

object Marks {
    private val parser = Parser.builder().enabledBlockTypes(setOf(FencedCodeBlock::class.java, ListBlock::class.java))
        .extensions(listOf(AutolinkExtension.create(), StrikethroughExtension.create())).includeSourceSpans(IncludeSourceSpans.BLOCKS_AND_INLINES).build()
    private val AT = Regex("<@([0-9A-Za-z]{26}|all)>")
    private val TASK = Regex("^\\[([ xX])]\\s+(?=\\S)")

    /** Lines across (`* * *`) and `[name]: address` are only text in a chat. This character, which no text has, before them hides them from the parser. */
    private const val HIDE = "\uFDD0"
    private fun hide(line: String): String {
        var i = 0
        fun space() { while (i < line.length && (line[i] == ' ' || line[i] == '\t')) i++ }
        space()
        while (i < line.length) {
            val rest = line.substring(i).trimEnd()
            val across = rest.first() in "*-_" && rest.count { it == rest[0] } >= 3 && rest.all { it == rest[0] || it == ' ' || it == '\t' }
            if (across || rest[0] == '[' && rest.indexOf(']').let { it > 1 && rest.getOrNull(it + 1) == ':' }) return line.substring(0, i) + HIDE + line.substring(i)
            // The same inside of a list.
            var to = i
            if (line[to] in "-+*") to++ else { while (to < line.length && line[to] in '0'..'9' && to - i < 9) to++; if (to == i || line.getOrNull(to) !in listOf('.', ')')) break; to++ }
            if (line.getOrNull(to) != ' ' && line.getOrNull(to) != '\t') break
            i = to
            space()
        }
        return line
    }
    /** Nobody means more than this, and drawing it could end the app. */
    private const val DEEPEST = 12
    private fun deep(n: Node): Int { var most = 0; val line = ArrayDeque(listOf(n to 0)); while (line.isNotEmpty()) { val (x, d) = line.removeLast(); most = maxOf(most, d); if (d <= 2 * DEEPEST) x.children().forEach { line += it to d + 1 } }; return most }

    fun of(text: String): List<Part> = try {
        Reader(text.replace("\r\n", "\n").replace(HIDE, "").split('\n').joinToString("\n", transform = ::hide)).run { parser.parse(source).let { if (deep(it) > 2 * DEEPEST) alone(text) else blocks(it) } }
    } catch (_: RuntimeException) { alone(text) } catch (_: StackOverflowError) { alone(text) }
    private fun alone(text: String) = listOf(Part.Words(words(text)))

    /** Only addresses of the web and mail. Anything else, such as `javascript:`, is no link. */
    fun safe(address: String): String? = address.takeIf { a -> listOf("https://", "http://", "mailto:").any { a.startsWith(it, true) && a.length > it.length } && a.none { it.isISOControl() || it == ' ' } }

    private class Reader(val source: String) {
        fun raw(n: Node): String {
            val s = n.sourceSpans
            return if (s.isEmpty()) "" else source.substring(s.first().inputIndex, s.last().let { it.inputIndex + it.length }).replace(HIDE, "")
        }
        fun blocks(of: Node): List<Part> = of.children().mapNotNull { n ->
            when (n) {
                is Paragraph -> Part.Words(joined(marks(n)))
                is FencedCodeBlock -> Part.Block(n.literal.replace(HIDE, "").trimEnd('\n'))
                is ListBlock -> Part.Points((n as? OrderedList)?.markerStartNumber, n.children().map(::point))
                else -> Part.Words(joined(words(raw(n).trimEnd())))
            }
        }
        private fun point(n: Node): Point {
            val inside = blocks(n)
            val begin = ((inside.firstOrNull() as? Part.Words)?.of?.firstOrNull() as? Mark.Plain)?.text
            val task = begin?.let(TASK::find) ?: return Point(null, inside)
            val w = inside.first() as Part.Words
            return Point(task.groupValues[1] != " ", listOf(Part.Words(listOf(Mark.Plain(begin.substring(task.range.last + 1))) + w.of.drop(1))) + inside.drop(1))
        }
        private fun marks(of: Node): List<Mark> = of.children().flatMap { n ->
            when (n) {
                is Text -> words(n.literal.replace(HIDE, ""))
                is SoftLineBreak, is HardLineBreak -> listOf(Mark.Plain("\n"))
                is StrongEmphasis -> listOf(Mark.Bold(joined(marks(n))))
                is Emphasis -> listOf(Mark.Italic(joined(marks(n))))
                is Strikethrough -> listOf(Mark.Strike(joined(marks(n))))
                is Code -> listOf(Mark.Code(n.literal.replace(HIDE, "")))
                // A picture would tell its server who has read the message, so it is only a link.
                is Link -> to(n, n.destination, marks(n))
                is Image -> to(n, n.destination, marks(n).ifEmpty { listOf(Mark.Plain("Picture")) })
                else -> words(raw(n))
            }
        }
        private fun to(n: Node, address: String, inside: List<Mark>): List<Mark> = safe(address)?.let { listOf(Mark.To(it, joined(inside))) } ?: words(raw(n))
    }
    private fun Node.children(): List<Node> = generateSequence(firstChild) { it.next }.toList()
    private fun words(text: String): List<Mark> {
        val out = mutableListOf<Mark>()
        var at = 0
        for (m in AT.findAll(text)) {
            if (m.range.first > at) out += Mark.Plain(text.substring(at, m.range.first))
            out += Mark.At(m.groupValues[1])
            at = m.range.last + 1
        }
        if (at < text.length) out += Mark.Plain(text.substring(at))
        return out
    }
    /** Mentions can be cut into pieces by the parser, so they are looked for again. */
    private fun joined(marks: List<Mark>): List<Mark> {
        val out = mutableListOf<Mark>()
        for (m in marks) {
            val last = out.lastOrNull()
            if (m is Mark.Plain && last is Mark.Plain) out[out.size - 1] = Mark.Plain(last.text + m.text) else out += m
        }
        return out.flatMap { if (it is Mark.Plain) words(it.text) else listOf(it) }
    }
}
