package io.twodb.engage

import java.net.URLDecoder

private val ADDRESS = Regex("""[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+""")
fun isAddress(a: String) = ADDRESS.matches(a)
fun nameOf(p: Person): String = p.name.trim().ifEmpty { p.address.ifEmpty { "Somebody" } }
fun wholeName(p: Person): String = if (p.name.isBlank()) p.address else "${p.name.trim()} <${p.address}>"
private fun same(a: String, b: String) = a.trim().equals(b.trim(), ignoreCase = true)

private val PIECE = Regex("""(?:"[^"]*"|<[^>]*>|[^,;\n"<])+""")
private val NAMED = Regex("""(.*?)\s*<([^<>]*)>""", RegexOption.DOT_MATCHES_ALL)
/** Reads `Asha <asha@example.com>, bruno@example.com`. Commas in quotes belong to a name. */
fun readPeople(text: String): List<Person> = PIECE.findAll(text).map { it.value.trim() }.filter { it.isNotEmpty() }.map { p ->
    NAMED.matchEntire(p)?.let { Person(it.groupValues[1].removePrefix("\"").removeSuffix("\"").trim(), it.groupValues[2].trim()) } ?: Person("", p)
}.toList()
fun withoutDoubles(people: List<Person>): List<Person> = people.distinctBy { it.address.trim().lowercase() }

data class Answer(val recipients: List<Person>, val cc: List<Person>)
/** Who gets an answer. Answering an own mail goes to the same people again. */
fun answerTo(m: Message, all: Boolean, mine: Set<String>): Answer {
    if (m.direction == "out") return Answer(m.recipients, if (all) m.cc else emptyList())
    val recipients = m.reply_to.ifEmpty { listOf(m.sender) }
    if (!all) return Answer(recipients, emptyList())
    val others = withoutDoubles((m.recipients + m.cc).filter { it.address.lowercase() !in mine })
    return Answer(recipients, others.filter { p -> recipients.none { same(it.address, p.address) } })
}
/** The address of the user that a mail came to, to answer from it. */
fun sentTo(m: Message, identities: List<Identity>): Identity? {
    val all = if (m.direction == "out") listOf(m.sender) else m.recipients + m.cc
    return identities.firstOrNull { i -> i.account_id == m.account_id && all.any { same(it.address, i.address) } }
}

/** Why a sender may not be who it says, or null. */
fun doubt(m: Message): String? {
    if (m.direction == "out") return null
    if (m.verified == "fail") return "This mail probably does not come from ${m.sender.address}. Do not open its links or files, and do not answer with anything private."
    // A name that looks like another address is a common trick.
    val inName = Regex("""[^\s@<>"']+@[^\s@<>"']+\.[a-z]+""", RegexOption.IGNORE_CASE).find(m.sender.name)?.value
    return if (inName != null && !same(inName, m.sender.address)) "The sender is called “$inName”, but the address is ${m.sender.address}." else null
}

/** What a new mail begins with. */
data class Start(val recipients: List<Person> = emptyList(), val cc: List<Person> = emptyList(), val bcc: List<Person> = emptyList(), val subject: String = "", val text: String = "")
/** `mailto:asha@example.com?subject=Hi`. It can come from any page or app, so it only fills in fields. */
fun readMailto(link: String): Start {
    val rest = link.replaceFirst(Regex("^mailto:", RegexOption.IGNORE_CASE), "")
    // A plus is a plus here, not a space.
    fun plain(t: String) = try { URLDecoder.decode(t.replace("+", "%2B"), "UTF-8") } catch (_: IllegalArgumentException) { t }
    val fields = rest.substringAfter('?', "").split('&')
    fun get(name: String) = fields.filter { it.startsWith("$name=", ignoreCase = true) }.map { plain(it.substring(name.length + 1)) }
    fun people(all: List<String>) = withoutDoubles(all.flatMap(::readPeople)).filter { isAddress(it.address) }.take(500)
    return Start(people(listOf(plain(rest.substringBefore('?'))) + get("to")), people(get("cc")), people(get("bcc")), get("subject").firstOrNull().orEmpty().take(1000), get("body").joinToString("\n").replace("\r\n", "\n").take(100_000))
}

/** What may be offered for a text. The answer is for what was typed a moment ago ([asked]); until the next one comes, only those that still fit are left. */
fun suggested(found: List<Person>, asked: String, text: String, chosen: List<Person>): List<Person> {
    val now = text.trim().lowercase()
    if (now.isEmpty() || asked.isEmpty()) return emptyList()
    return found.filter { p -> (asked.lowercase() == now || now in "${p.name} ${p.address}".lowercase()) && chosen.none { same(it.address, p.address) } }
}
