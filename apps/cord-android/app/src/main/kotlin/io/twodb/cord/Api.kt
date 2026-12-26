package io.twodb.cord

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

// The answers of cord-api. The names are those of the contract, so nothing has to be translated.

@Immutable @Serializable
data class Person(val id: String, val kind: String = "person", val name: String, val about: String = "", val picture: String? = null, val active: Boolean = true, val made_by: String? = null)
@Immutable @Serializable
data class Chat(
    val id: String, val kind: String, val one: String? = null, val two: String? = null, val title: String = "", val about: String = "", val picture: String? = null, val who_writes: String = "all",
    val created_by: String, val created_at: Long,
)
@Immutable @Serializable data class Member(val chat_id: String, val user_id: String, val admin: Boolean = false, val added_by: String = "", val joined_at: Long = 0)
@Immutable @Serializable
data class Message(
    val id: String, val chat_id: String, val number: Long? = null, val thread_id: String? = null, val also_in_chat: Boolean = false, val quote_id: String? = null, val sender_id: String, val kind: String = "text", val text: String = "",
    val call_id: String? = null, val notice: JsonElement = JsonNull, val forwarded: Boolean = false, val via: String? = null, val sent_at: Long, val edited_at: Long? = null, val deleted_at: Long? = null,
) {
    val deleted get() = deleted_at != null
}
@Immutable @Serializable data class Reaction(val message_id: String, val user_id: String, val emoji: String, val chat_id: String, val at: Long)
@Immutable @Serializable
data class Attachment(
    val id: String, val chat_id: String, val message_id: String, val file: String? = null, val name: String, val kind: String, val size: Long, val width: Long? = null, val height: Long? = null, val millis: Long? = null,
    val preview: String = "", val place: String = "", val arrived: Boolean = false,
)
@Immutable @Serializable data class Receipt(val chat_id: String, val user_id: String, val delivered: Long = 0, val read: Long = 0)
@Immutable @Serializable
data class Mine(
    val user_id: String, val chat_id: String, val read: Long = 0, val cleared: Long = 0, val unread_mark: Boolean = false, val pinned: Boolean = false, val archived: Boolean = false, val muted_until: Long? = null, val mentions: Boolean = true,
)
@Immutable @Serializable
data class Preference(
    val id: String = "", val user_id: String = "", val receipts: Boolean = true, val presence: Boolean = true, val preview: String = "all", val quiet_from: String? = null, val quiet_to: String? = null, val time_zone: String = "UTC",
)
@Immutable @Serializable
data class Call(val id: String, val chat_id: String, val by: String, val video: Boolean = false, val state: String, val started_at: Long, val answered_at: Long? = null, val ended_at: Long? = null)
@Immutable @Serializable data class Quote(val id: String, val sender: String, val kind: String, val text: String, val deleted: Boolean = false)
@Immutable @Serializable data class ThreadInfo(val replies: Int, val last_at: Long, val people: List<String> = emptyList(), val follows: Boolean = false, val unread: Int = 0)
@Immutable @Serializable
data class MessageInfo(
    val message: Message, val attachments: List<Attachment> = emptyList(), val reactions: List<Reaction> = emptyList(), val quote: Quote? = null, val thread: ThreadInfo? = null, val call: Call? = null, val starred: Boolean = false,
)
@Immutable @Serializable
data class ChatInfo(
    val chat: Chat, val members: List<Member> = emptyList(), val receipts: List<Receipt> = emptyList(), val pins: List<Quote> = emptyList(), val mine: Mine? = null, val last: MessageInfo? = null, val unread: Int = 0, val mentioned: Boolean = false,
) {
    val id get() = chat.id
    val group get() = chat.kind == "group"
}
@Serializable data class Overview(val people: List<Person>, val chats: List<ChatInfo>, val preference: Preference? = null, val threads: Int = 0)
@Serializable data class Page(val messages: List<MessageInfo>, val more_before: Boolean = false, val more_after: Boolean = false, val next: String? = null)

/** Notifications, see `News` in cord-client. */
@Serializable data class News(val chat: String, val thread: String? = null, val title: String, val group: Boolean, val fresh: Boolean, val silent: Boolean, val mentioned: Boolean = false, val open: Boolean = true, val lines: List<NewsLine>, val number: Long)
@Serializable data class NewsLine(val sender: String, val name: String, val text: String, val at: Long)

/** A chat, or one of its threads. */
@Immutable data class Place(val chat: String, val thread: String? = null) { val key get() = if (thread == null) chat else "$chat/$thread" }
/** `cord__attachment` and so on, and the row whose file it is. */
@Immutable data class FileAt(val table: String, val key: String, val file: String)
val Attachment.at get() = file?.let { FileAt("cord__attachment", id, it) }
val Person.at get() = picture?.let { FileAt("cord__person", id, it) }
val Chat.at get() = picture?.let { FileAt("cord__chat", id, it) }
