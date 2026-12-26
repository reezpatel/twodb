package io.twodb.cord

import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.serialization.json.*

const val ME = "01MAJME0000000000000000000"
const val BEN = "01MAJBEN000000000000000000"
const val CLEO = "01MAJC1E000000000000000000"
/** 25 December 2026, 12:00 UTC. */
const val NOON = 1_798_200_000_000

/** What Rust answers, made up: chats, messages, and what the user does with them. */
class FakeCord(id: String = "home-1") : FakeWorkspace(id, ME) {
    val messages = mutableListOf<MessageInfo>()
    val chats = linkedMapOf<String, ChatInfo>()
    val people = mutableListOf(Person(ME, name = "Asha Rao"), Person(BEN, name = "Ben Cho"), Person(CLEO, name = "Cleo Diaz"))
    var preference: Preference? = null
    var threads = 0
    var drafts = mapOf<String, String>()
    var news = listOf<News>()
    /** Thrown instead of an answer. */
    var fails: (String) -> BridgeException? = { null }
    var last = 0L
    /** Without a network: messages stay without a number. */
    var offline = false

    fun chat(kind: String = "group", title: String = "Garden", members: List<String> = listOf(ME, BEN, CLEO), id: String = Ids.new()): String {
        val two = members.filter { it != ME }
        chats[id] = ChatInfo(
            Chat(id, kind, if (kind == "direct") ME else null, if (kind == "direct") two.firstOrNull() else null, title, created_by = ME, created_at = 1), members.map { Member(id, it, it == ME) },
            two.map { Receipt(id, it) }, mine = Mine(ME, id),
        )
        return id
    }
    fun direct(with: String = BEN) = chat("direct", "", listOf(ME, with))
    fun change(id: String, tell: Boolean = true, change: (ChatInfo) -> ChatInfo) { chats[id] = change(chats[id]!!); if (tell) changed() }
    fun edit(id: String, change: (MessageInfo) -> MessageInfo) { val i = messages.indexOfFirst { it.message.id == id }; messages[i] = change(messages[i]); changed() }
    fun say(chat: String, by: String = BEN, text: String = "x", tell: Boolean = true, more: (Message) -> Message = { it }): MessageInfo {
        val n = ++last
        val info = MessageInfo(more(Message(Ids.new(), chat, n, sender_id = by, text = text, sent_at = NOON + n * 1000)))
        messages += info
        if (tell) changed()
        return info
    }
    fun many(chat: String, n: Int, by: String = BEN) = repeat(n) { say(chat, by, "m${it + 1}", false) }
    fun changed() { changes.tryEmit(setOf("cord__message")) }
    fun hear(text: String) = streams.forEach { it.trySend(Json.parseToJsonElement(text)) }

    private fun inChat(m: Message, chat: String) = m.chat_id == chat && (m.thread_id == null || m.also_in_chat)
    /** Those without a number are the last ones. */
    private val MessageInfo.n get() = message.number ?: (Long.MAX_VALUE - 1)
    fun info(id: String): ChatInfo {
        val c = chats[id] ?: throw wrong("cord.not_found", "It does not exist any more, or you are not in this chat.")
        val all = messages.filter { inChat(it.message, id) && it.n > c.mine!!.cleared }
        return c.copy(last = all.maxByOrNull { it.n }, unread = all.count { it.message.number != null && it.n > maxOf(c.mine!!.read, c.mine.cleared) && it.message.sender_id != ME && !it.message.deleted })
    }
    private fun page(l: List<MessageInfo>, before: Boolean = false, after: Boolean = false, next: String? = null) = KitJson.encodeToJsonElement(Page(l, before, after, next))

    override fun answer(method: String, params: JsonElement): JsonElement {
        fails(method)?.let { throw it }
        val p = params.jsonObject
        fun text(name: String) = p[name]?.jsonPrimitive?.contentOrNull
        fun number(name: String) = p[name]?.jsonPrimitive?.longOrNull
        return when (method) {
            "cord.start" -> KitJson.encodeToJsonElement(Overview(people, chats.keys.map(::info), preference, threads))
            "cord.chat.get" -> KitJson.encodeToJsonElement(info(text("id")!!))
            "cord.message.list" -> {
                val (chat, thread, count) = Triple(text("chat")!!, text("thread"), number("count")!!.toInt())
                val cleared = info(chat).mine!!.cleared
                val all = messages.filter { if (thread != null) it.message.thread_id == thread || it.message.id == thread else inChat(it.message, chat) && it.n > cleared }.sortedBy { it.n }
                val found = text("around")?.let { id ->
                    // Also for one that is not shown here, such as an answer in a thread.
                    val at = (messages.firstOrNull { it.message.id == id && it.message.chat_id == chat } ?: throw wrong("cord.not_found")).n
                    all.filter { it.n <= at }.takeLast(count - count / 2) + all.filter { it.n > at }.take(count / 2)
                } ?: number("after")?.let { a -> all.filter { it.n > a && it.n < (number("before") ?: Long.MAX_VALUE) }.take(count) } ?: all.filter { it.n < (number("before") ?: Long.MAX_VALUE) }.takeLast(count)
                val (first, end) = (found.firstOrNull()?.n ?: number("before") ?: 0) to (found.lastOrNull()?.n ?: number("after") ?: Long.MAX_VALUE)
                page(found.asReversed(), all.any { it.n < first }, all.any { it.n > end })
            }
            "cord.message.send" -> {
                val m = KitJson.decodeFromJsonElement<Message>(p["message"]!!)
                val files = KitJson.decodeFromJsonElement<List<Attachment>>(p["attachments"]!!)
                val quoted = messages.firstOrNull { it.message.id == m.quote_id }?.message
                messages += MessageInfo(m.copy(number = if (offline) null else ++last), files, quote = quoted?.let { Quote(it.id, it.sender_id, it.kind, it.text) })
                changed(); JsonNull
            }
            "cord.message.edit" -> { edit(text("id")!!) { it.copy(message = it.message.copy(text = text("text")!!, edited_at = 5)) }; JsonNull }
            "cord.message.delete" -> { edit(text("id")!!) { it.copy(message = it.message.copy(text = "", deleted_at = 5)) }; JsonNull }
            "cord.message.star" -> { edit(text("message")!!) { it.copy(starred = p["on"]!!.jsonPrimitive.boolean) }; JsonNull }
            "cord.message.react" -> {
                val mine = Reaction(text("message")!!, ME, text("emoji")!!, "", 1)
                edit(mine.message_id) { it.copy(reactions = it.reactions.filter { r -> r.user_id != ME || r.emoji != mine.emoji } + if (p["on"]!!.jsonPrimitive.boolean) listOf(mine) else emptyList()) }; JsonNull
            }
            "cord.message.read" -> { if (text("thread") == null) change(text("chat")!!) { it.copy(mine = it.mine!!.copy(read = maxOf(it.mine.read, number("number")!!), unread_mark = false)) }; JsonNull }
            "cord.message.receipts" -> KitJson.encodeToJsonElement(messages.first { it.message.id == text("message") }.let { m -> chats[m.message.chat_id]!!.receipts })
            "cord.chat.save_mine" -> { val m = KitJson.decodeFromJsonElement<Mine>(p["mine"]!!); change(m.chat_id) { it.copy(mine = m) }; JsonNull }
            "cord.chat.direct" -> KitJson.encodeToJsonElement(chats.values.firstOrNull { it.other(ME) == text("user") } ?: info(direct(text("user")!!)))
            "cord.chat.group" -> KitJson.encodeToJsonElement(info(chat(title = text("title")!!, members = listOf(ME) + p["members"]!!.jsonArray.map { it.jsonPrimitive.content }, id = text("id")!!)))
            "cord.chat.leave", "cord.chat.delete" -> { chats.remove(text("chat")); changed(); JsonNull }
            "cord.preference.save" -> { preference = KitJson.decodeFromJsonElement(p["preference"]!!); changed(); JsonNull }
            "cord.search" -> page(messages.filter { text("text")!! in it.message.text }.asReversed())
            "cord.thread.list", "cord.message.starred", "cord.chat.media" -> page(if (method == "cord.message.starred") messages.filter { it.starred } else emptyList())
            "cord.device.drafts" -> KitJson.encodeToJsonElement(drafts)
            "cord.device.news" -> KitJson.encodeToJsonElement(news)
            "cord.device.told" -> { val told = p["chats"]!!.jsonObject.keys; news = news.map { if (it.chat in told) it.copy(fresh = false) else it }; JsonNull }
            else -> super.answer(method, params)
        }
    }
}
fun of(j: JsonElement, name: String) = j.jsonObject[name]!!.jsonPrimitive.contentOrNull
