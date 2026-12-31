package io.twodb.engage

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

// The rows and answers of `contracts/engage-api`, with the same names. Times are milliseconds since 1970.

@Serializable data class Person(val name: String = "", val address: String = "")

@Serializable
data class Account(
    val id: String, val owner_id: String = "", val provider: String = "imap", val address: String = "", val name: String = "", val color: String = "#475ba4", val signature: String = "", val calendars: Boolean = false, val contacts: Boolean = false,
    val notify: String = "all", val state: String = "ready", val problem: String? = null, val calendars_problem: String? = null, val contacts_problem: String? = null, val access_until: Long? = null, val imported: Long = 0, val to_import: Long = 0, val created_at: Long = 0,
)
@Serializable data class Identity(val account_id: String, val id: String, val address: String, val name: String, val signature: String? = null)
@Serializable data class Label(val id: String, val owner_id: String = "", val name: String, val color: String, val inside: String? = null, val position: Double = 0.0)

@Serializable
data class Thread(
    val id: String, val owner_id: String = "", val account_id: String = "", val subject: String = "", val snippet: String = "", val people: List<Person> = emptyList(), val messages: Long = 1, val has_files: Boolean = false, val has_sent: Boolean = false, val last_at: Long = 0,
    val last_in_at: Long = 0, val place: String = "inbox", val placed_for: Long = 0, val seen_at: Long = 0, val starred: Boolean = false, val muted: Boolean = false, val snoozed_until: Long? = null,
)
@Serializable data class ThreadInfo(val thread: Thread, val labels: List<String> = emptyList(), val unread: Boolean = false)
@Serializable data class ThreadPage(val threads: List<ThreadInfo>, val next: String? = null)
@Serializable data class Invite(val uid: String, val cancelled: Boolean = false, val title: String = "", val starts_at: Long = 0, val event_id: String? = null)
@Serializable
data class Message(
    val id: String, val owner_id: String = "", val account_id: String = "", val thread_id: String = "", val direction: String = "in", val header_id: String = "", val sender: Person = Person(), val recipients: List<Person> = emptyList(), val cc: List<Person> = emptyList(),
    val bcc: List<Person> = emptyList(), val reply_to: List<Person> = emptyList(), val subject: String = "", val snippet: String = "", val at: Long = 0, val size: Long = 0, val verified: String = "unknown", val unsubscribe: String? = null, val invite: Invite? = null,
    val original: String? = null, val trashed: Boolean = false,
)
@Serializable data class Body(val id: String, val owner_id: String = "", val text: String = "", val html: String? = null, val cut: Boolean = false)
@Serializable data class Attachment(val message_id: String, val id: String, val name: String = "", val kind: String = "", val size: Long = 0, val content_id: String? = null, val file: String? = null)
@Serializable data class ThreadDetails(val info: ThreadInfo, val messages: List<Message>, val bodies: List<Body> = emptyList(), val attachments: List<Attachment> = emptyList(), val drafts: List<Draft> = emptyList())
@Serializable data class LoadedImage(val kind: String, val data: String)

@Serializable
data class Draft(
    val id: String, val owner_id: String = "", val account_id: String, val identity_id: String? = null, val about: String? = null, val kind: String = "new", val recipients: List<Person> = emptyList(), val cc: List<Person> = emptyList(), val bcc: List<Person> = emptyList(),
    val subject: String = "", val html: String = "", val state: String = "draft", val send_at: Long? = null, val problem: String? = null, val edited_at: Long = 0,
)
@Serializable data class DraftFile(val draft_id: String, val id: String, val name: String, val kind: String, val size: Long, val content_id: String? = null, val file: String? = null, val copy_of: String? = null)
@Serializable data class DraftDetails(val draft: Draft, val files: List<DraftFile> = emptyList())
@Serializable data class Sender(val id: String, val owner_id: String = "", val address: String, val name: String = "", val written: Long = 0, val last_at: Long = 0, val show_images: Boolean = false, val blocked: Boolean = false)

@Serializable data class Condition(val field: String, val has: String = "")
@Serializable data class Rule(val id: String, val owner_id: String = "", val account_id: String? = null, val name: String, val conditions: List<Condition>, val actions: List<JsonElement>, val active: Boolean = true, val position: Double = 0.0)

@Serializable
data class Calendar(
    val id: String, val owner_id: String = "", val account_id: String? = null, val name: String, val color: String = "#2f8f9d", val time_zone: String = "UTC", val for_everybody: Boolean = false, val read_only: Boolean = false, val from_link: Boolean = false,
    val checked_at: Long? = null, val problem: String? = null,
)
@Serializable data class CalendarView(val calendar_id: String, val user_id: String, val color: String? = null, val shown: Boolean = true, val reminders: List<Int> = emptyList())
/** [answer] is Waiting, Yes, No or Maybe. */
@Serializable data class Guest(val person: Person, val answer: String = "Waiting", val optional: Boolean = false)
@Serializable
data class Event(
    val id: String, val calendar_id: String, val uid: String = "", val title: String = "", val description: String = "", val location: String = "", val link: String? = null, val all_day: Boolean = false, val starts_at: Long, val ends_at: Long, val time_zone: String = "UTC",
    val repeats: String? = null, val skipped: List<Long> = emptyList(), val over_at: Long = 0, val series_id: String? = null, val instead_of: Long? = null, val state: String = "confirmed", val busy: Boolean = true, val organizer: Person? = null,
    val guests: List<Guest> = emptyList(), val reminders: List<Int>? = null, val edited_at: Long = 0,
)
@Serializable data class Occurrence(val event: Event, val starts_at: Long, val ends_at: Long) { val key get() = "${event.id}.$starts_at" }
@Serializable data class Reminder(val event: Event, val starts_at: Long, val at: Long)

@Serializable
data class ContactRow(
    val id: String, val owner_id: String = "", val account_id: String? = null, val source: String = "twodb", val name: String = "", val first_name: String = "", val last_name: String = "", val company: String = "", val job: String = "", val notes: String = "",
    val birthday: String? = null, val photo: String? = null, val starred: Boolean = false, val edited_at: Long = 0,
)
@Serializable data class ContactValue(val contact_id: String, val id: String, val kind: String, val label: String = "", val value: String = "", val plain: String = "")
@Serializable data class Group(val id: String, val owner_id: String = "", val name: String)
@Serializable data class Contact(val contact: ContactRow, val values: List<ContactValue> = emptyList(), val groups: List<String> = emptyList())
@Serializable data class ContactPage(val contacts: List<Contact>, val next: String? = null)

@Serializable data class SmsLine(val id: String, val owner_id: String = "", val device: String = "", val phone: String = "", val sim: String = "", val number: String = "", val color: String = "#2f6e48", val seen_at: Long = 0)
@Serializable
data class SmsThread(
    val id: String, val owner_id: String = "", val line_id: String = "", val numbers: List<String> = emptyList(), val snippet: String = "", val last_at: Long = 0, val last_in_at: Long = 0, val place: String = "inbox", val placed_for: Long = 0, val seen_at: Long = 0,
    val starred: Boolean = false, val muted: Boolean = false,
) { val unread get() = last_in_at > seen_at }
@Serializable
data class Sms(
    val id: String, val owner_id: String = "", val line_id: String, val thread_id: String, val direction: String, val number: String, val body: String, val at: Long, val state: String, val problem: String? = null, val code: String? = null,
)
@Serializable data class SmsFile(val sms_id: String, val id: String, val kind: String, val size: Long, val file: String)
@Serializable data class SmsThreadLabel(val thread_id: String, val label_id: String)
@Serializable data class SmsThreadPage(val threads: List<SmsThread>, val labels: List<SmsThreadLabel> = emptyList(), val codes: List<Sms> = emptyList(), val next: String? = null)
@Serializable data class SmsThreadDetails(val thread: SmsThread, val labels: List<SmsThreadLabel> = emptyList())
@Serializable data class SmsPage(val messages: List<Sms>, val files: List<SmsFile> = emptyList(), val next: String? = null)

@Serializable
data class Preference(
    val id: String, val owner_id: String = "", val default_account: String? = null, val default_calendar: String? = null, val undo_seconds: Long = 10, val time_zone: String, val week_starts: String = "monday", val swipe_left: String = "archive", val swipe_right: String = "read",
)
@Serializable data class Unread(val account: String? = null, val line: String? = null, val count: Int)
/** [security] is Tls or StartTls. */
@Serializable data class MailServer(val host: String = "", val port: Int, val security: String = "Tls")
@Serializable data class Preset(val id: String, val label: String, val imap: MailServer, val smtp: MailServer, val hint: String = "")
@Serializable data class Provider(val id: String, val label: String = "", val ready: Boolean = false, val presets: List<Preset> = emptyList())
@Serializable data class ImapServers(val user: String, val imap: MailServer, val smtp: MailServer)
@Serializable data class Begun(val id: String, val url: String, val app_url: String? = null)
@Serializable data class Member(val user: String, val name: String, val disabled: Boolean = false)
@Serializable
data class Overview(
    val accounts: List<Account> = emptyList(), val identities: List<Identity> = emptyList(), val labels: List<Label> = emptyList(), val calendars: List<Calendar> = emptyList(), val calendar_views: List<CalendarView> = emptyList(), val lines: List<SmsLine> = emptyList(),
    val groups: List<Group> = emptyList(), val preference: Preference? = null, val unread: List<Unread> = emptyList(), val providers: List<Provider> = emptyList(),
) {
    fun unreadMail(account: String? = null) = unread.filter { it.account != null && (account == null || it.account == account) }.sumOf { it.count }
    val unreadSms get() = unread.filter { it.line != null }.sumOf { it.count }
    /** The addresses of the user. */
    val mine: Set<String> get() = (accounts.map { it.address } + identities.map { it.address }).map { it.lowercase() }.toSet()
}
@Serializable data class Found(val threads: List<ThreadInfo> = emptyList(), val events: List<Event> = emptyList(), val contacts: List<ContactRow> = emptyList(), val sms: List<Sms> = emptyList(), val next: String? = null)

// What `engage.device` gives, see plugins/engage/client/src/device.rs.
@Serializable data class NewMail(val id: String, val thread: String, val account: String, val from: String, val address: String, val subject: String, val snippet: String, val at: Long)
@Serializable data class News(val fresh: List<NewMail> = emptyList(), val gone: List<String> = emptyList())
/** A message in the store of the phone. */
@Serializable data class PhoneSms(val incoming: Boolean, val numbers: List<String>, val at: Long, val body: String, val read: Boolean, val failed: Boolean = false)
@Serializable data class TakenSms(val sms: Sms, val place: String = "inbox", val muted: Boolean = false, val unread: Boolean = true)
@Serializable data class PhoneValue(val kind: String, val label: String, val value: String)
@Serializable
data class PhoneFields(
    val name: String = "", val first_name: String = "", val last_name: String = "", val company: String = "", val job: String = "", val notes: String = "", val birthday: String? = null, val starred: Boolean = false, val values: List<PhoneValue> = emptyList(),
)
@Serializable data class PhoneContact(val id: String, val mark: String, val fields: PhoneFields, val photo: String? = null)
@Serializable data class ContactChanges(val changed: List<PhoneContact> = emptyList(), val gone: List<String> = emptyList())

/** Which ones of a repeating event are meant. */
enum class Part(val label: String) { This("Only this one"), From("This one and all later ones"), All("All") }
fun which(part: Part, startsAt: Long): JsonElement = when (part) {
    Part.All -> JsonPrimitive("All")
    Part.This -> buildJsonObject { putJsonObject("OnlyThis") { put("starts_at", startsAt) } }
    Part.From -> buildJsonObject { putJsonObject("FromHere") { put("starts_at", startsAt) } }
}
/** An action of a rule as a word: `Archive`, or `label 01K..`. */
fun wordOf(action: JsonElement): String = (action as? JsonPrimitive)?.contentOrNull ?: "label " + ((((action as? kotlinx.serialization.json.JsonObject)?.get("Label") as? kotlinx.serialization.json.JsonObject)?.get("label") as? JsonPrimitive)?.contentOrNull.orEmpty())
fun actionOf(word: String): JsonElement = if (word.startsWith("label ")) buildJsonObject { putJsonObject("Label") { put("label", word.removePrefix("label ")) } } else JsonPrimitive(word)
