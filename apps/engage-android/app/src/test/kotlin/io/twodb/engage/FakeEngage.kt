package io.twodb.engage

import io.twodb.kit.*
import io.twodb.kit.testing.*
import kotlinx.serialization.json.*

const val ME = "01MAJME0000000000000000000"
const val MAIL_ACCOUNT = "01MAJACC000000000000000000"
const val CALENDAR = "01MAJCA1000000000000000000"
const val HOME_SPACE = "01MAJSPACE0000000000000000"

/** The app without its Rust library. */
class TestEngage : EngageApp() {
    var bridge = FakeBridge()
    override suspend fun open(): AppBridge = bridge
}

/** What Rust answers, made up. Lists are kept in memory, and the methods change them as the real ones do. */
class FakeEngage(id: String = "home-1", server: String = "https://twodb.example.com") : FakeWorkspace(id, ME, server) {
    var start = Overview(
        accounts = listOf(Account(MAIL_ACCOUNT, ME, address = "asha@x.com", name = "Asha Rao", signature = "<p>Asha</p>", created_at = 1)),
        calendars = listOf(Calendar(CALENDAR, ME, null, "Home", time_zone = "UTC")),
        preference = Preference("01MAJPREF00000000000000000", ME, time_zone = "UTC"),
        providers = listOf(Provider("gmail", "Gmail", true), Provider("imap", "Mail server", true, listOf(Preset("yahoo", "Yahoo", MailServer("imap.yahoo.com", 993), MailServer("smtp.yahoo.com", 465), "Yahoo needs an app password.")))),
    )
    val threads = linkedMapOf<String, ThreadDetails>()
    val drafts = linkedMapOf<String, DraftDetails>()
    val occurrences = mutableListOf<Occurrence>()
    val contacts = linkedMapOf<String, Contact>()
    val texts = linkedMapOf<String, SmsThread>()
    val smsLabels = mutableSetOf<SmsThreadLabel>()
    val sms = mutableListOf<Sms>()
    val smsFiles = mutableListOf<SmsFile>()
    val rules = mutableListOf<Rule>()
    val senders = mutableListOf<Sender>()
    var news = News()
    var reminders = listOf<Reminder>()
    var phoneChanges: (Map<String, String>) -> ContactChanges = { ContactChanges() }
    var phoneTake: (JsonObject) -> PhoneContact? = { null }
    /** Thrown instead of an answer. */
    var fails: (String) -> BridgeException? = { null }
    var spaceList = listOf(HOME_SPACE to "Home")
    private var clock = System.currentTimeMillis()
    private fun tick() = ++clock

    override suspend fun spaces() = spaceList
    fun tell(vararg tables: String) { changes.tryEmit(tables.map { "engage__$it" }.toSet()) }
    /** As if it came from elsewhere. */
    fun put(new: Overview) { start = new; tell("account", "sms_line") }
    fun asked(method: String): JsonObject = of(method).last().jsonObject

    fun mail(subject: String, from: Person = Person("Ben Cho", "ben@x.com"), text: String = "Hello from $subject", html: String? = null, place: String = "inbox", unread: Boolean = true, message: (Message) -> Message = { it }, files: List<Attachment> = emptyList()): ThreadInfo {
        val (t, m) = Ids.new() to Ids.new()
        val at = tick()
        val row = message(Message(m, ME, MAIL_ACCOUNT, t, "in", "<$m>", from, listOf(Person("Asha Rao", "asha@x.com")), subject = subject, snippet = text, at = at, verified = "pass"))
        val info = ThreadInfo(Thread(t, ME, MAIL_ACCOUNT, subject, text, listOf(from), last_at = at, last_in_at = at, place = place, has_files = files.isNotEmpty()), unread = unread)
        threads[t] = ThreadDetails(info, listOf(row), listOf(Body(m, ME, text, html)), files.map { it.copy(message_id = m) })
        tell("thread")
        return info
    }
    fun event(title: String, at: Long, long: Long = HOUR, change: (Event) -> Event = { it }): Event {
        val e = change(Event(Ids.new(), CALENDAR, title = title, starts_at = at, ends_at = at + long))
        occurrences += Occurrence(e, at, at + long)
        tell("event")
        return e
    }
    fun contact(name: String, vararg values: Pair<String, String>, change: (ContactRow) -> ContactRow = { it }): Contact {
        val id = Ids.new()
        return Contact(change(ContactRow(id, ME, name = name, first_name = name.substringBefore(' '), last_name = name.substringAfter(' ', ""))), values.map { (k, v) -> ContactValue(id, Ids.new(), k, "", v, v.filter { it != ' ' }) }).also { contacts[id] = it; tell("contact") }
    }
    fun text(number: String, body: String, line: String = "01MAJ11NE00000000000000000", mine: Boolean = false, code: String? = null, state: String = if (mine) "sent" else "received", at: Long = tick()): Sms {
        val t = texts.values.firstOrNull { it.numbers == listOf(number) && it.line_id == line } ?: SmsThread(Ids.new(), ME, line, listOf(number))
        val m = Sms(Ids.new(), ME, line, t.id, if (mine) "out" else "in", number, body, at, state, code = code)
        sms += m
        texts[t.id] = t.copy(snippet = body, last_at = at, last_in_at = if (mine) t.last_in_at else at)
        tell("sms")
        return m
    }

    private inline fun <reified T> json(v: T) = KitJson.encodeToJsonElement(v)
    private inline fun <reified T> read(p: JsonObject, name: String): T = KitJson.decodeFromJsonElement(p.getValue(name))
    private fun change(p: JsonObject) {
        for (id in read<List<String>>(p, "ids")) {
            val d = threads[id] ?: continue
            val t = d.info.thread
            val snooze = p["snooze"]
            threads[id] = d.copy(info = d.info.copy(
                thread = t.copy(
                    place = p.word("place") ?: t.place, starred = p.yes("starred") ?: t.starred, muted = p.yes("muted") ?: t.muted,
                    snoozed_until = when (snooze) { is JsonObject -> snooze.getValue("Until").jsonObject.getValue("at").jsonPrimitive.long; is JsonPrimitive -> if (snooze is JsonNull) t.snoozed_until else null; else -> t.snoozed_until },
                ),
                labels = d.info.labels - read<List<String>>(p, "remove_labels").toSet() + read<List<String>>(p, "add_labels"), unread = p.yes("read")?.not() ?: d.info.unread,
            ))
        }
        tell("thread")
    }
    private fun JsonObject.word(name: String) = this[name]?.jsonPrimitive?.contentOrNull
    private fun JsonObject.yes(name: String) = this[name]?.jsonPrimitive?.booleanOrNull
    private fun shown(v: String, t: ThreadInfo): Boolean { val s = t.snoozed(); return when (v) { "inbox" -> t.thread.place == "inbox" && !s; "all" -> t.thread.place !in setOf("spam", "trash"); "starred" -> t.thread.starred; "snoozed" -> s; "sent" -> t.thread.has_sent; else -> t.thread.place == v } }
    private fun <T, P> page(all: List<T>, p: JsonObject, make: (List<T>, String?) -> P): P {
        val from = p.word("after")?.toInt() ?: 0
        val count = p.getValue("count").jsonPrimitive.int
        return make(all.drop(from).take(count), (from + count).takeIf { it < all.size }?.toString())
    }

    override fun answer(method: String, params: JsonElement): JsonElement {
        fails(method)?.let { throw it }
        answers[method]?.let { return it(params) }
        val p = params as? JsonObject ?: JsonObject(emptyMap())
        fun id() = p.word("id")!!
        return when (method.removePrefix("engage.")) {
            "start" -> json(start.copy(unread = listOf(Unread(MAIL_ACCOUNT, null, threads.values.count { it.info.unread && shown("inbox", it.info) }), Unread(null, "line", texts.values.count { it.unread && it.place == "inbox" }))))
            "thread.list" -> page(threads.values.map { it.info }.filter { shown(p.word("view")!!, it) && (p.word("label") ?: "").let { l -> l.isEmpty() || l in it.labels } && (p.yes("unread_only") != true || it.unread) }.sortedByDescending { it.thread.last_at }, p) { l, n -> json(ThreadPage(l, n)) }
            "thread.get" -> threads[id()]?.let { json(it.copy(drafts = drafts.values.map(DraftDetails::draft).filter { d -> it.messages.any { m -> m.id == d.about } })) } ?: throw wrong("engage.not_found", "It does not exist any more.")
            "thread.change" -> { change(p); JsonNull }
            "sender.list" -> json(senders.toList())
            "sender.save" -> { val a = p.word("address")!!; val old = senders.firstOrNull { it.address == a } ?: Sender(Ids.new(), ME, a); senders -= old; senders += old.copy(blocked = p.yes("blocked") ?: old.blocked, show_images = p.yes("show_images") ?: old.show_images); senders.removeIf { !it.blocked && !it.show_images }; tell("sender"); JsonNull }
            "sender.suggest" -> json(contacts.values.flatMap { c -> c.values.filter { it.kind == "email" }.map { Person(c.contact.name, it.value) } }.filter { p.word("text")!! in "${it.name} ${it.address}".lowercase() })
            "draft.save" -> {
                val d = read<Draft>(p, "draft")
                val old = drafts[d.id]
                if (old != null && old.draft.edited_at != p["read_at"]?.jsonPrimitive?.longOrNull) throw wrong("engage.draft_changed", "It was changed elsewhere.")
                if (old == null && p["read_at"]?.jsonPrimitive?.longOrNull != null) throw wrong("engage.not_found")
                val new = d.copy(state = "draft", edited_at = tick())
                drafts[d.id] = DraftDetails(new, old?.files.orEmpty()); tell("draft"); json(new)
            }
            "draft.list" -> json(drafts.values.toList())
            "draft.send" -> { val d = drafts[id()] ?: throw wrong("engage.not_found"); val new = d.draft.copy(state = "queued", send_at = p["at"]?.jsonPrimitive?.longOrNull ?: (System.currentTimeMillis() + 10_000)); drafts[new.id] = d.copy(draft = new); tell("draft"); json(new) }
            "draft.undo" -> { val d = drafts[id()] ?: throw wrong("engage.not_found"); val new = d.draft.copy(state = "draft", send_at = null, edited_at = tick()); drafts[new.id] = d.copy(draft = new); tell("draft"); json(new) }
            "draft.delete" -> { drafts.remove(id()); tell("draft"); JsonNull }
            "draft.attach" -> { val f = read<DraftFile>(p, "file"); val d = drafts.getValue(f.draft_id); drafts[f.draft_id] = d.copy(files = d.files.filter { it.id != f.id } + if (p.yes("remove") == true) emptyList() else listOf(f)); JsonNull }
            "device.draft.attach" -> {
                val path = calls.last { it.method == method }.files.single().path
                val f = DraftFile(p.word("draft")!!, Ids.new(), p.word("name")!!, p.word("kind")!!, java.io.File(path).length(), file = Ids.new())
                val d = drafts.getValue(f.draft_id); drafts[f.draft_id] = d.copy(files = d.files + f); json(f)
            }
            "event.list" -> { val (a, b) = p.getValue("from").jsonPrimitive.long to p.getValue("until").jsonPrimitive.long; json(occurrences.filter { it.starts_at < b && it.ends_at > a }.sortedBy { it.starts_at }) }
            "event.get" -> occurrences.firstOrNull { it.event.id == id() }?.let { json(it.event) } ?: throw wrong("engage.not_found")
            "event.save" -> { val e = read<Event>(p, "event"); occurrences.removeIf { it.event.id == e.id }; occurrences += Occurrence(e, e.starts_at, e.ends_at); tell("event"); json(e) }
            "event.delete" -> { occurrences.removeIf { it.event.id == id() }; tell("event"); JsonNull }
            "contact.list" -> { val t = p.word("text")?.lowercase(); page(contacts.values.filter { c -> (t == null || t in c.contact.name.lowercase() || c.values.any { t in it.plain }) && (p.yes("starred_only") != true || c.contact.starred) && p.word("group").let { it == null || it in c.groups } }.sortedBy { it.contact.name }, p) { l, n -> json(ContactPage(l, n)) } }
            "contact.get" -> contacts[id()]?.let { json(it) } ?: throw wrong("engage.not_found", "It does not exist any more.")
            "contact.save" -> { val c = read<Contact>(p, "contact"); contacts[c.contact.id] = c; tell("contact"); JsonNull }
            "contact.delete" -> { contacts.remove(id()); tell("contact"); JsonNull }
            "contact.merge" -> { val ids = read<List<String>>(p, "ids"); contacts[ids[0]] = contacts.getValue(ids[0]).let { c -> c.copy(values = ids.flatMap { contacts.getValue(it).values }) }; ids.drop(1).forEach(contacts::remove); tell("contact"); JsonNull }
            "contact.save_group" -> { val g = read<Group>(p, "group"); put(start.copy(groups = start.groups.filter { it.id != g.id } + g)); JsonNull }
            "search" -> { val t = p.word("text")!!.lowercase(); val k = read<List<String>>(p, "kinds"); json(Found(
                threads.values.map { it.info }.filter { "mail" in k && t in "${it.thread.subject} ${it.thread.people} ${it.thread.snippet}".lowercase() }, occurrences.map { it.event }.filter { "events" in k && t in it.title.lowercase() },
                contacts.values.filter { "contacts" in k && t in it.contact.name.lowercase() }.map { it.contact }, sms.filter { "sms" in k && t in it.body.lowercase() },
            )) }
            "sms.threads" -> { val v = p.word("view")!!; val lines = read<List<String>>(p, "lines"); val label = p.word("label"); val codes = sms.filter { it.code != null }.groupBy { it.thread_id }.mapValues { it.value.last() }
                val wanted = texts.values.filter { (label != null || if (v == "codes") it.id in codes else it.place == v) && (lines.isEmpty() || it.line_id in lines) && (label == null || smsLabels.any { l -> l.thread_id == it.id && l.label_id == label }) }.sortedByDescending { it.last_at }
                page(wanted, p) { l, n -> json(SmsThreadPage(l, smsLabels.filter { a -> l.any { it.id == a.thread_id } }, if (v == "codes") l.map { codes.getValue(it.id) } else emptyList(), n)) } }
            "sms.thread" -> texts[id()]?.let { json(SmsThreadDetails(it, smsLabels.filter { l -> l.thread_id == it.id })) } ?: throw wrong("engage.not_found", "It does not exist any more.")
            "device.sms.thread" -> json(texts[id()])
            "sms.list" -> page(sms.filter { it.thread_id == p.word("thread") }.sortedByDescending { it.at }, p) { l, n -> json(SmsPage(l, smsFiles.filter { f -> l.any { it.id == f.sms_id } }, n)) }
            "sms.change" -> { for (i in read<List<String>>(p, "ids")) texts[i]?.let { t -> texts[i] = t.copy(place = p.word("place") ?: t.place, muted = p.yes("muted") ?: t.muted, seen_at = when (p.yes("read")) { true -> t.last_in_at; false -> 0; null -> t.seen_at })
                for (label in read<List<String>>(p, "remove_labels")) smsLabels.removeIf { it.thread_id == i && it.label_id == label }
                for (label in read<List<String>>(p, "add_labels")) smsLabels += SmsThreadLabel(i, label) }; tell("sms_thread"); JsonNull }
            "sms.send" -> json(sent(p, "queued"))
            "sms.delete" -> { sms.removeIf { it.id == id() }; tell("sms"); JsonNull }
            "device.sms.send" -> if (sms.any { it.id == id() }) JsonNull else json(sent(p, "sending"))
            "device.sms.line" -> { val l = read<SmsLine>(p, "line"); put(start.copy(lines = start.lines.filter { it.id != l.id } + l)); JsonNull }
            "device.sms.take" -> json(read<List<PhoneSms>>(p, "messages").map { m ->
                val line = p.word("line")!!
                val old = sms.firstOrNull { it.line_id == line && it.body == m.body && it.at == m.at }
                val row = old ?: text(m.numbers.joinToString(","), m.body, line, !m.incoming, Regex("\\b\\d{6}\\b").find(m.body)?.value.takeIf { m.incoming }, at = m.at)
                val t = texts.getValue(row.thread_id).let { t -> if (m.read) t.copy(seen_at = maxOf(t.seen_at, m.at)).also { texts[t.id] = it } else t }
                TakenSms(row, t.place, t.muted, t.unread)
            })
            "device.sms.file" -> { smsFiles += SmsFile(p.word("sms")!!, Ids.new(), p.word("kind")!!, 1, Ids.new()); JsonNull }
            "device.sms.waiting" -> { val lines = read<List<String>>(p, "lines"); val w = sms.filter { it.state == "queued" && it.line_id in lines }; sms.replaceAll { if (it in w) it.copy(state = "sending") else it }; json(w.map { it.copy(state = "sending") }) }
            "device.sms.report" -> { sms.replaceAll { if (it.id == id()) it.copy(state = p.word("state")!!, problem = p.word("problem")) else it }; tell("sms"); JsonNull }
            "device.news" -> json(news)
            "device.told" -> { val ids = read<List<String>>(p, "mails"); news = news.copy(fresh = news.fresh.filter { it.id !in ids }); JsonNull }
            "device.reminders" -> json(reminders.filter { it.at > p.getValue("after").jsonPrimitive.long })
            "device.contacts.changes" -> json(phoneChanges(p.getValue("known").jsonObject.mapValues { it.value.jsonPrimitive.content }))
            "device.contacts.take" -> json(phoneTake(p))
            "label.save" -> { val l = read<Label>(p, "label"); put(start.copy(labels = start.labels.filter { it.id != l.id } + l)); JsonNull }
            "label.delete" -> { put(start.copy(labels = start.labels.filter { it.id != id() })); JsonNull }
            "rule.list" -> json(rules.toList())
            "rule.save" -> { val r = read<Rule>(p, "rule"); rules.removeIf { it.id == r.id }; rules += r; tell("rule"); JsonNull }
            "preference.save" -> { put(start.copy(preference = read(p, "preference"))); JsonNull }
            "calendar.view" -> { val v = read<CalendarView>(p, "view"); put(start.copy(calendar_views = start.calendar_views.filter { it.calendar_id != v.calendar_id } + v)); JsonNull }
            else -> if (method == "kernel.members") json(listOf(Member(ME, "Asha Rao"))) else super.answer(method, params)
        }
    }
    private fun sent(p: JsonObject, state: String): Sms {
        val m = text(read<List<String>>(p, "numbers").joinToString(","), p.word("body")!!, p.word("line")!!, true, state = state)
        sms[sms.lastIndex] = m.copy(id = p.word("id")!!)
        return sms.last()
    }
}
