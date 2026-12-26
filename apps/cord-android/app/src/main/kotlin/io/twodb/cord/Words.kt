package io.twodb.cord

import io.twodb.kit.Shows
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.time.LocalDate

// The same words as webapp/cord-ui/src/parts/{words,context}.

typealias NameOf = (String) -> String

/** What happened in the chat, as a sentence. */
fun noticeText(m: Message, me: String, nameOf: NameOf): String {
    val who = if (m.sender_id == me) "You" else nameOf(m.sender_id)
    val n = m.notice
    if (n is JsonPrimitive) return when (n.contentOrNull) {
        "Created" -> "$who made this group"
        "Left" -> "$who left"
        "Pictured" -> "$who changed the picture"
        else -> ""
    }
    val (what, more) = (n as? JsonObject)?.entries?.firstOrNull() ?: return ""
    fun of(field: String) = ((more as? JsonObject)?.get(field) as? JsonPrimitive)?.contentOrNull.orEmpty()
    fun whom() = of("user").let { if (it == me) "you" else nameOf(it) }
    return when (what) {
        "Added" -> "$who added ${whom()}"
        "Removed" -> "$who removed ${whom()}"
        "Titled" -> "$who named the group “${of("title")}”"
        "MadeAdmin" -> "$who made ${whom()} an admin"
        "Pinned" -> "$who pinned a message"
        else -> ""
    }
}
/** `5 minutes`, `1 hour 5 minutes` */
fun lasted(ms: Long): String {
    val s = (ms + 500) / 1000
    fun some(n: Long, what: String) = "$n $what${if (n == 1L) "" else "s"}"
    if (s < 60) return some(s, "second")
    return listOfNotNull((s / 3600).takeIf { it > 0 }?.let { some(it, "hour") }, (s % 3600 / 60).takeIf { it > 0 }?.let { some(it, "minute") }).joinToString(" ")
}
fun callText(c: Call, me: String): String {
    val what = if (c.video) "Video call" else "Voice call"
    val mine = c.by == me
    return when {
        c.state == "ended" && c.answered_at != null && c.ended_at != null -> "$what, ${lasted(c.ended_at - c.answered_at)}"
        c.state == "running" -> "$what, going on"
        c.state == "ringing" -> "$what, ringing"
        c.state == "missed" || c.state == "cancelled" -> if (mine) "$what, no answer" else "Missed ${what.lowercase()}"
        c.state == "declined" -> if (mine) "$what, declined" else "$what, you declined"
        c.state == "busy" -> if (mine) "$what, busy" else "Missed ${what.lowercase()}"
        else -> "$what, it did not work"
    }
}
data class Presence(val online: Boolean, val lastSeen: Long?)
fun seenLine(p: Presence?, show: Shows, now: Long = System.currentTimeMillis()): String? {
    if (p?.online == true) return "online"
    val at = p?.lastSeen ?: return null
    val minutes = Math.floorDiv(now - at, 60_000L)
    return if (minutes < 1) "last seen just now" else if (minutes < 60) "last seen $minutes min ago" else "last seen ${show.short(at, now)}"
}
fun typingText(names: List<String>) = when (names.size) { 1 -> "${names[0]} is typing…"; 2 -> "${names[0]} and ${names[1]} are typing…"; else -> "${names.size} people are typing…" }
fun repliesText(n: Int) = if (n == 0) "No replies yet" else if (n == 1) "1 reply" else "$n replies"
/** `1:05` */
fun clock(millis: Long): String = (millis.coerceAtLeast(0) / 1000).let { s -> if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s % 3600 / 60, s % 60) else "%d:%02d".format(s / 60, s % 60) }
fun sizeText(bytes: Long): String = when { bytes < 1000 -> "$bytes B"; bytes < 1_000_000 -> "${bytes / 1000} KB"; else -> "%.1f MB".format(bytes / 1e6) }

/** A message in one line, as in the list of chats. */
fun oneLine(kind: String, text: String, deleted: Boolean, nameOf: NameOf, files: List<Attachment> = emptyList()): String {
    if (deleted) return "Deleted message"
    if (kind == "voice") return "🎤 Voice message"
    if (kind == "call") return "📞 Call"
    val words = plain(text, nameOf)
    val first = files.firstOrNull() ?: return words
    val (sign, name) = when { first.kind.startsWith("image/") -> "📷" to "Picture"; first.kind.startsWith("video/") -> "🎬" to "Video"; else -> "📎" to first.name }
    return "$sign ${words.ifEmpty { if (files.size > 1) "${files.size} files" else name }}"
}
fun oneLine(m: MessageInfo, nameOf: NameOf) = oneLine(m.message.kind, m.message.text, m.message.deleted, nameOf, m.attachments)
fun oneLine(q: Quote, nameOf: NameOf) = oneLine(q.kind, q.text, q.deleted, nameOf).ifEmpty { "File" }

fun ChatInfo.other(me: String): String? = if (group) null else if (chat.one == me) chat.two else chat.one
fun ChatInfo.muted(now: Long = System.currentTimeMillis()) = (mine?.muted_until ?: 0) > now
fun ChatInfo.admin(me: String) = members.any { it.user_id == me && it.admin }
val ChatInfo.time get() = last?.message?.sent_at ?: chat.created_at
/** Pinned ones above all others, then the latest first. */
val inList: Comparator<ChatInfo> = compareByDescending<ChatInfo> { it.mine?.pinned == true }.thenByDescending { it.time }
val ChatInfo.isNew get() = unread > 0 || mine?.unread_mark == true

/** How far a message of the user is. */
enum class Sent(val label: String) { Waiting("Not sent yet"), Sent("Sent"), Arrived("Arrived"), Read("Read") }
fun sentState(m: Message, c: ChatInfo, people: Map<String, Person>): Sent {
    val number = m.number ?: return Sent.Waiting
    // Nobody knows how far an agent has read.
    val others = c.members.filter { it.user_id != m.sender_id && people[it.user_id]?.kind != "agent" }
    if (others.isEmpty()) return Sent.Sent
    fun all(far: (Receipt) -> Long) = others.all { o -> (c.receipts.firstOrNull { it.user_id == o.user_id }?.let(far) ?: 0) >= number }
    if (all(Receipt::read) && (m.thread_id == null || m.also_in_chat)) return Sent.Read
    return if (all(Receipt::delivered)) Sent.Arrived else Sent.Sent
}

/** What is drawn in a chat, from old to new. */
sealed interface Entry { val key: String }
data class DayEntry(override val key: String, val day: LocalDate) : Entry
data object NewEntry : Entry { override val key = "new" }
data class NoticeEntry(val info: MessageInfo) : Entry { override val key get() = info.message.id }
/** [first] of several from the same person. */
data class MessageEntry(val info: MessageInfo, val first: Boolean) : Entry { override val key get() = info.message.id }

/** [newAfter] is the number of the last message that was read when the chat was opened. */
fun entries(messages: List<MessageInfo>, show: Shows, me: String, newAfter: Long?): List<Entry> {
    val out = ArrayList<Entry>(messages.size + 8)
    var day: LocalDate? = null
    var marked = newAfter == null
    var before: Message? = null
    for (info in messages) {
        val m = info.message
        val today = show.day(m.sent_at)
        if (today != day) { day = today; out += DayEntry("day-$today-${m.id}", today); before = null }
        if (!marked && (m.number ?: Long.MAX_VALUE) > newAfter!! && m.sender_id != me && m.kind != "notice") { marked = true; out += NewEntry; before = null }
        if (m.kind == "notice") { out += NoticeEntry(info); before = null; continue }
        val b = before
        out += MessageEntry(info, b == null || b.sender_id != m.sender_id || b.via != m.via || m.sent_at - b.sent_at > 5 * 60_000)
        before = m
    }
    return out
}
