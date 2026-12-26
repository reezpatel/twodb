package io.twodb.engage

import kotlinx.serialization.json.*

/** What a change does to conversations. Null: it stays. [snooze] 0 ends it. */
data class Patch(val place: String? = null, val read: Boolean? = null, val starred: Boolean? = null, val muted: Boolean? = null, val snooze: Long? = null, val add: List<String> = emptyList(), val remove: List<String> = emptyList())

fun ThreadInfo.changed(p: Patch) = ThreadInfo(
    thread.copy(place = p.place ?: thread.place, starred = p.starred ?: thread.starred, muted = p.muted ?: thread.muted, snoozed_until = if (p.snooze == null) thread.snoozed_until else p.snooze.takeIf { it > 0 }),
    labels.filter { it !in p.remove } + p.add.filter { it !in labels }, if (p.read == null) unread else !p.read,
)
/** What brings a conversation back to how it is now. */
fun ThreadInfo.back(p: Patch) = Patch(
    thread.place.takeIf { p.place != null }, (!unread).takeIf { p.read != null }, thread.starred.takeIf { p.starred != null }, thread.muted.takeIf { p.muted != null }, (thread.snoozed_until ?: 0).takeIf { p.snooze != null },
    p.remove.filter { it in labels }, p.add.filter { it !in labels },
)
fun ThreadInfo.snoozed(now: Long = System.currentTimeMillis()) = (thread.snoozed_until ?: 0) > now

private const val MOST = 500
/** The requests for a change, which may differ for each conversation. */
fun requests(changes: List<Pair<ThreadInfo, Patch>>): List<JsonObject> = changes.filter { it.second != Patch() }.groupBy({ it.second }, { it.first.thread.id }).flatMap { (p, ids) ->
    ids.chunked(MOST).map { some ->
        buildJsonObject {
            put("ids", js(some)); put("place", p.place); put("read", p.read); put("starred", p.starred); put("muted", p.muted)
            put("snooze", when (p.snooze) { null -> JsonNull; 0L -> JsonPrimitive("Never"); else -> buildJsonObject { putJsonObject("Until") { put("at", p.snooze) } } })
            put("add_labels", js(p.add)); put("remove_labels", js(p.remove))
        }
    }
}
fun many(n: Int) = if (n == 1) "Conversation" else "$n conversations"

/** Labels in order, with those inside others after them. */
fun tree(labels: List<Label>): List<Pair<Label, Int>> {
    val ids = labels.map { it.id }.toSet()
    // One inside a label that is gone is shown at the top.
    val of = labels.sortedWith(compareBy<Label> { it.position }.thenBy { it.name }).groupBy { it.inside?.takeIf { i -> i in ids && i != it.id } }
    val out = mutableListOf<Pair<Label, Int>>()
    val seen = HashSet<String>()
    fun add(inside: String?, depth: Int) { for (l in of[inside].orEmpty()) if (seen.add(l.id)) { out += l to depth; add(l.id, depth + 1) } }
    add(null, 0)
    // Two labels inside each other would not be seen at all.
    for (l in labels) if (seen.add(l.id)) out += l to 0
    return out
}

val VIEWS = linkedMapOf("inbox" to "Inbox", "starred" to "Starred", "snoozed" to "Snoozed", "sent" to "Sent", "drafts" to "Drafts", "archive" to "Archive", "all" to "All mail", "spam" to "Spam", "trash" to "Trash")
val PLACES = mapOf("archive" to "Archive", "spam" to "Spam", "trash" to "Trash")
/** What a swipe does. The settings have them as words. */
val SWIPES = linkedMapOf("archive" to "Archive", "trash" to "Trash", "snooze" to "Snooze", "read" to "Read or unread", "star" to "Star", "none" to "Nothing")
