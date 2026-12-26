package io.twodb.cord

import java.text.BreakIterator

// The same as webapp/cord-ui/src/lib/text.ts. A mention is saved as `<@id>` or `<@all>`; while writing, people see and type names.

data class Named(val id: String, val name: String)
private val MARK = Regex("<@([0-9A-Za-z]{26}|all)>")
private val SPACES = Regex("\\s+")
private val CODE = Regex("```[\\s\\S]*?(?:```|$)|`[^`\\n]+`")

private fun letterAt(s: String, i: Int) = i in s.indices && Character.isLetterOrDigit(s.codePointAt(if (s[i].isLowSurrogate() && i > 0) i - 1 else i))
/** One name for each. If two have the same, the second one gets a number. */
fun namesOf(people: List<Named>): Map<String, String> {
    val used = hashSetOf("all")
    return people.associate { p ->
        val plain = p.name.trim().replace(SPACES, " ").ifEmpty { "Somebody" }
        var name = plain
        var n = 2
        while (!used.add(name.lowercase())) name = "$plain (${n++})"
        p.id to name
    }
}
/** `<@01MAJ..>` becomes `@Asha Rao`, if somebody has this id. */
fun withNames(text: String, people: List<Named>): String {
    val names = namesOf(people)
    return MARK.replace(text) { m -> m.groupValues[1].let { if (it == "all") "@all" else names[it]?.let { n -> "@$n" } ?: m.value } }
}
/** The other way. The longest name that fits counts. [all] says whether everybody can be mentioned here. */
fun withIds(text: String, people: List<Named>, all: Boolean): String {
    val names = (namesOf(people).toList() + if (all) listOf("all" to "all") else emptyList()).sortedByDescending { it.second.length }
    val out = StringBuilder()
    fun words(part: String) {
        var i = 0
        while (i < part.length) {
            val begins = part[i] == '@' && !letterAt(part, i - 1) && part.getOrNull(i - 1) != '<'
            val found = if (begins) names.firstOrNull { (_, n) -> part.regionMatches(i + 1, n, 0, n.length, ignoreCase = true) && !letterAt(part, i + 1 + n.length) } else null
            if (found != null) { out.append("<@").append(found.first).append('>'); i += found.second.length + 1 } else out.append(part[i++])
        }
    }
    // Code stays as it is.
    var at = 0
    for (m in CODE.findAll(text)) { words(text.substring(at, m.range.first)); out.append(m.value); at = m.range.last + 1 }
    words(text.substring(at))
    return out.toString()
}

private val LINK = Regex("\\[([^\\]\\n]+)]\\((?:https?:|mailto:)[^)\\s]*\\)")
private val SIGNS = Regex("(?<![\\p{L}\\p{N}])[*_~`]+(?=\\S)|(?<=\\S)[*_~`]+(?![\\p{L}\\p{N}])")
/** In one line, without the signs for bold and so on, as in the list of chats. */
fun plain(text: String, nameOf: (String) -> String): String =
    text.replace(MARK) { "@" + it.groupValues[1].let { id -> if (id == "all") "all" else nameOf(id) } }.replace(LINK, "$1").replace(SIGNS, "").replace(SPACES, " ").trim()

/** What the user is about to mention: from where the `@` is up to the cursor. */
fun mentionAt(text: String, cursor: Int, names: List<String>): Pair<Int, List<String>>? {
    val at = text.lastIndexOf('@', cursor - 1)
    if (at < 0 || cursor - at > 60 || letterAt(text, at - 1)) return null
    val word = text.substring(at + 1, cursor)
    if ('\n' in word) return null
    val found = names.filter { n -> n.startsWith(word, true) || word.isNotEmpty() && n.split(' ').drop(1).any { it.startsWith(word, true) } }
    return if (found.isEmpty() || found.any { it.equals(word, true) } && found.size == 1) null else at to found.take(6)
}

/** One to three emoji and nothing else: they are shown large. */
fun onlyEmoji(text: String): Boolean {
    val t = text.filterNot { it.isWhitespace() }
    if (t.isEmpty() || t.length > 60) return false
    val it = BreakIterator.getCharacterInstance().apply { setText(t) }
    var from = 0
    var n = 0
    while (true) {
        val to = it.next()
        if (to == BreakIterator.DONE) return n in 1..3
        if (++n > 3 || !isEmoji(t.substring(from, to))) return false
        from = to
    }
}
fun isEmoji(t: String): Boolean {
    val first = t.codePointAt(0)
    // Digits and signs like © are emoji only with what follows them.
    if ("\uFE0F" in t || "\u20E3" in t) return first !in 0x30..0x39 && first != 0x23 && first != 0x2A || "\u20E3" in t
    // Half of a flag.
    if (first in 0x1F1E6..0x1F1FF) return t.codePointCount(0, t.length) == 2
    return first in 0x1F000..0x1FAFF || first in EMOJI_ALONE
}
/** Those outside of the emoji planes that are pictures by themselves. */
private val EMOJI_ALONE = ("231A 231B 23E9 23EA 23EB 23EC 23F0 23F3 25FD 25FE 2614 2615 2648 2649 264A 264B 264C 264D 264E 264F 2650 2651 2652 2653 267F 2693 26A1 26AA 26AB 26BD 26BE 26C4 26C5 26CE 26D4 26EA 26F2 26F3 26F5 26FA 26FD " +
    "2705 270A 270B 2728 274C 274E 2753 2754 2755 2757 2795 2796 2797 27B0 27BF 2B1B 2B1C 2B50 2B55").split(' ').map { it.toInt(16) }.toSet()
