package io.twodb.engage.sms

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.provider.BaseColumns
import android.provider.Telephony.Mms
import android.provider.Telephony.Sms
import android.telephony.PhoneNumberUtils
import androidx.core.net.toUri
import io.twodb.engage.PhoneSms
import java.io.IOException
import java.io.InputStream

/** A message of the phone, with its place there. [sub] is the SIM; it may be gone. */
data class StoredSms(val id: Long, val sub: Int, val sms: PhoneSms, val date: Long, /** Pictures and other files of an MMS. */ val parts: List<StoredPart> = emptyList())
data class StoredPart(val id: Long, val kind: String)

private const val SENDER = 137
private const val TO = 151
private const val CC = 130

/** The store for messages that all SMS apps of a phone share. Only the app with the role can write into it. */
class SmsStore(private val context: Context) {
    private val all get() = context.contentResolver
    private inline fun <T> each(uri: Uri, columns: Array<String>, where: String?, args: Array<String>?, order: String?, row: (Cursor) -> T): List<T> =
        all.query(uri, columns, where, args, order)?.use { c -> buildList { while (c.moveToNext()) add(row(c)) } }.orEmpty()

    //== What comes in
    /** Null if it is there already: Android gives a message again if the app ended while it was saved. */
    fun received(number: String, body: String, sentAt: Long, sub: Int, now: Long): Uri? {
        val same = each(Sms.Inbox.CONTENT_URI, arrayOf(BaseColumns._ID), "${Sms.ADDRESS} = ? AND ${Sms.BODY} = ? AND ${Sms.DATE_SENT} = ? AND ${Sms.DATE} > ?", arrayOf(number, body, "$sentAt", "${now - 24 * 3_600_000}"), null) { it.getLong(0) }
        if (same.isNotEmpty() && sentAt > 0) return null
        return all.insert(Sms.Inbox.CONTENT_URI, ContentValues().apply {
            put(Sms.ADDRESS, number); put(Sms.BODY, body); put(Sms.DATE, now); put(Sms.DATE_SENT, sentAt); put(Sms.READ, 0); put(Sms.SEEN, 0); put(Sms.SUBSCRIPTION_ID, sub)
        }) ?: throw IOException("The phone did not save the message.")
    }

    //== What goes out
    /** Gives its id. */
    fun sending(number: String, body: String, at: Long, sub: Int): Long {
        val uri = all.insert(Sms.Outbox.CONTENT_URI, ContentValues().apply { put(Sms.ADDRESS, number); put(Sms.BODY, body); put(Sms.DATE, at); put(Sms.READ, 1); put(Sms.SEEN, 1); put(Sms.TYPE, Sms.MESSAGE_TYPE_OUTBOX); put(Sms.SUBSCRIPTION_ID, sub) })
        return uri?.let(ContentUris::parseId) ?: throw IOException("The phone did not save the message.")
    }
    fun became(id: Long, type: Int) { all.update(ContentUris.withAppendedId(Sms.CONTENT_URI, id), ContentValues().apply { put(Sms.TYPE, type) }, null, null) }
    fun delivered(id: Long) { all.update(ContentUris.withAppendedId(Sms.CONTENT_URI, id), ContentValues().apply { put(Sms.STATUS, Sms.STATUS_COMPLETE) }, null, null) }

    //== Reading
    private val columns = arrayOf(BaseColumns._ID, Sms.ADDRESS, Sms.BODY, Sms.DATE, Sms.READ, Sms.TYPE, Sms.SUBSCRIPTION_ID)
    private val taken = "${Sms.TYPE} IN (${Sms.MESSAGE_TYPE_INBOX}, ${Sms.MESSAGE_TYPE_SENT}, ${Sms.MESSAGE_TYPE_FAILED})"
    private fun sms(c: Cursor): StoredSms {
        val type = c.getInt(5)
        val (number, at) = c.getString(1).orEmpty() to c.getLong(3)
        return StoredSms(c.getLong(0), if (c.isNull(6)) -1 else c.getInt(6), PhoneSms(type == Sms.MESSAGE_TYPE_INBOX, listOfNotNull(number.takeIf(::isSender)), at, c.getString(2).orEmpty(), c.getInt(4) != 0, type == Sms.MESSAGE_TYPE_FAILED), at)
    }
    /** The next ones by their id, which grows. */
    fun smsAfter(id: Long, most: Int) = each(Sms.CONTENT_URI, columns, "${BaseColumns._ID} > ? AND $taken", arrayOf("$id"), "${BaseColumns._ID} ASC LIMIT $most", ::sms)
    /** Older ones, the newest first. */
    fun smsBefore(at: Place, last: Long, most: Int) =
        each(Sms.CONTENT_URI, columns, "${BaseColumns._ID} <= ? AND $taken AND (${Sms.DATE} < ? OR ${Sms.DATE} = ? AND ${BaseColumns._ID} < ?)", arrayOf("$last", "${at.date}", "${at.date}", "${at.id}"), "${Sms.DATE} DESC, ${BaseColumns._ID} DESC LIMIT $most", ::sms)
    /** The newest id of what came before this time. */
    fun lastSms(before: Long) = last(Sms.CONTENT_URI, "${Sms.DATE} < $before")
    fun lastMms(before: Long) = last(Mms.CONTENT_URI, "${Mms.DATE} < ${before / 1000}")
    private fun last(uri: Uri, where: String) = each(uri, arrayOf(BaseColumns._ID), where, null, "${BaseColumns._ID} DESC LIMIT 1") { it.getLong(0) }.firstOrNull() ?: 0
    fun count(lastSms: Long, lastMms: Long): Int = each(Sms.CONTENT_URI, arrayOf(BaseColumns._ID), "${BaseColumns._ID} <= ? AND $taken", arrayOf("$lastSms"), null) { }.size + each(Mms.CONTENT_URI, arrayOf(BaseColumns._ID), "${BaseColumns._ID} <= ? AND $complete", arrayOf("$lastMms"), null) { }.size

    /** Read in Engage, so also for other apps. */
    fun read(numbers: List<String>, until: Long) {
        val those = numbers.map(::bare).toSet()
        val ids = each(Sms.Inbox.CONTENT_URI, arrayOf(BaseColumns._ID, Sms.ADDRESS), "${Sms.READ} = 0 AND ${Sms.DATE} <= ?", arrayOf("$until"), null) { it.getLong(0) to it.getString(1).orEmpty() }.filter { bare(it.second) in those }.map { it.first }
        for (id in ids) all.update(ContentUris.withAppendedId(Sms.CONTENT_URI, id), ContentValues().apply { put(Sms.READ, 1); put(Sms.SEEN, 1) }, null, null)
    }
    /** The one that was taken over with this time and text. */
    fun delete(incoming: Boolean, at: Long, body: String, multimedia: Boolean = false) {
        if (multimedia) {
            val box = if (incoming) "${Mms.MESSAGE_BOX} = ${Mms.MESSAGE_BOX_INBOX}" else "${Mms.MESSAGE_BOX} <> ${Mms.MESSAGE_BOX_INBOX}"
            all.delete(Mms.CONTENT_URI, "${Mms.DATE} = ? AND $box", arrayOf("${at / 1000}"))
            return
        }
        val types = if (incoming) "${Sms.TYPE} = ${Sms.MESSAGE_TYPE_INBOX}" else "${Sms.TYPE} <> ${Sms.MESSAGE_TYPE_INBOX}"
        all.delete(Sms.CONTENT_URI, "${Sms.DATE} = ? AND ${Sms.BODY} = ? AND $types", arrayOf("$at", body))
    }

    //== MMS
    // 132: it was fetched. 128: it was sent.
    private val complete = "((${Mms.MESSAGE_BOX} = ${Mms.MESSAGE_BOX_INBOX} AND ${Mms.MESSAGE_TYPE} = 132) OR (${Mms.MESSAGE_BOX} = ${Mms.MESSAGE_BOX_SENT} AND ${Mms.MESSAGE_TYPE} = 128))"
    private val mmsColumns = arrayOf(BaseColumns._ID, Mms.DATE, Mms.READ, Mms.MESSAGE_BOX, Mms.SUBSCRIPTION_ID, Mms.SUBJECT)
    private fun mms(c: Cursor): StoredSms {
        val (id, date) = c.getLong(0) to c.getLong(1)
        val incoming = c.getInt(3) == Mms.MESSAGE_BOX_INBOX
        val people = each("content://mms/$id/addr".toUri(), arrayOf(Mms.Addr.ADDRESS, Mms.Addr.TYPE), null, null, null) { it.getString(0).orEmpty() to it.getInt(1) }.filter { isSender(it.first) && it.first != "insert-address-token" }
        val from = people.filter { it.second == SENDER }.map { it.first }
        val to = people.filter { it.second == TO || it.second == CC }.map { it.first }.distinct()
        val parts = each("content://mms/$id/part".toUri(), arrayOf(BaseColumns._ID, Mms.Part.CONTENT_TYPE, Mms.Part.TEXT), null, null, "${Mms.Part.SEQ}, ${BaseColumns._ID}") { Triple(it.getLong(0), it.getString(1).orEmpty(), it.getString(2)) }
        val text = listOfNotNull(c.getString(5)?.trim()?.ifEmpty { null }) + parts.filter { it.second == "text/plain" }.mapNotNull { it.third?.trim()?.ifEmpty { null } }
        // To one phone only: then the other number is the own one.
        val numbers = if (incoming) from + (if (to.size > 1) to else emptyList()) else to
        return StoredSms(id, if (c.isNull(4)) -1 else c.getInt(4), PhoneSms(incoming, numbers, date * 1000, text.joinToString("\n"), c.getInt(2) != 0), date, parts.filter { it.second != "text/plain" && it.second != "application/smil" }.map { StoredPart(it.first, it.second) })
    }
    fun mmsAfter(id: Long, most: Int) = each(Mms.CONTENT_URI, mmsColumns, "${BaseColumns._ID} > ? AND $complete", arrayOf("$id"), "${BaseColumns._ID} ASC LIMIT $most", ::mms)
    fun mmsBefore(at: Place, last: Long, most: Int) =
        each(Mms.CONTENT_URI, mmsColumns, "${BaseColumns._ID} <= ? AND $complete AND (${Mms.DATE} < ? OR ${Mms.DATE} = ? AND ${BaseColumns._ID} < ?)", arrayOf("$last", "${at.date}", "${at.date}", "${at.id}"), "${Mms.DATE} DESC, ${BaseColumns._ID} DESC LIMIT $most", ::mms)
    fun open(part: Long): InputStream = all.openInputStream("content://mms/part/$part".toUri()) ?: throw IOException("nothing there")

    /** An MMS that waits at the phone company. It is saved at once, so nothing is lost if it cannot be fetched. */
    fun announced(n: Mms1.Notice, sub: Int, now: Long): Long {
        val same = each(Mms.CONTENT_URI, arrayOf(BaseColumns._ID), "${Mms.TRANSACTION_ID} = ? AND ${Mms.CONTENT_LOCATION} = ?", arrayOf(n.transaction, n.location), null) { it.getLong(0) }
        if (same.isNotEmpty()) return same[0]
        val uri = all.insert(Mms.Inbox.CONTENT_URI, ContentValues().apply {
            put(Mms.MESSAGE_TYPE, 130); put(Mms.MMS_VERSION, 18); put(Mms.TRANSACTION_ID, n.transaction); put(Mms.CONTENT_LOCATION, n.location); put(Mms.DATE, now / 1000); put(Mms.READ, 0); put(Mms.SEEN, 0); put(Mms.SUBSCRIPTION_ID, sub)
            put(Mms.MESSAGE_BOX, Mms.MESSAGE_BOX_INBOX); put(Mms.MESSAGE_SIZE, n.size); n.subject?.let { put(Mms.SUBJECT, it) }
        }) ?: throw IOException("The phone did not save the message.")
        val id = ContentUris.parseId(uri)
        address(id, n.from, SENDER)
        return id
    }
    /** What was announced as [notice] is here now. */
    fun fetched(notice: Long, m: Mms1.Message, sub: Int, now: Long) {
        val uri = all.insert(Mms.Inbox.CONTENT_URI, ContentValues().apply {
            // Another type, so nobody takes it before all of it is there.
            put(Mms.MESSAGE_TYPE, 130); put(Mms.MMS_VERSION, 18); put(Mms.TRANSACTION_ID, m.transaction); put(Mms.DATE, now / 1000); put(Mms.DATE_SENT, m.date); put(Mms.READ, 0); put(Mms.SEEN, 0); put(Mms.SUBSCRIPTION_ID, sub)
            put(Mms.MESSAGE_BOX, Mms.MESSAGE_BOX_INBOX); put(Mms.CONTENT_TYPE, "application/vnd.wap.multipart.related"); m.subject?.let { put(Mms.SUBJECT, it) }; m.id?.let { put(Mms.MESSAGE_ID, it) }
        }) ?: throw IOException("The phone did not save the message.")
        val id = ContentUris.parseId(uri)
        address(id, m.from, SENDER)
        m.to.forEach { address(id, it, TO) }
        m.cc.forEach { address(id, it, CC) }
        m.parts.forEachIndexed { i, p ->
            val part = all.insert("content://mms/$id/part".toUri(), ContentValues().apply { put(Mms.Part.SEQ, i); put(Mms.Part.CONTENT_TYPE, p.kind); put(Mms.Part.CONTENT_LOCATION, "part$i"); put(Mms.Part.NAME, "part$i"); if (p.text != null) { put(Mms.Part.TEXT, p.text); put(Mms.Part.CHARSET, 106) } }) ?: throw IOException("The phone did not save a part of the message.")
            if (p.text == null) (all.openOutputStream(part) ?: throw IOException("nowhere")).use { it.write(p.data) }
        }
        all.update(ContentUris.withAppendedId(Mms.CONTENT_URI, id), ContentValues().apply { put(Mms.MESSAGE_TYPE, 132) }, null, null)
        all.delete(ContentUris.withAppendedId(Mms.CONTENT_URI, notice), null, null)
    }
    private fun address(id: Long, number: String?, type: Int) {
        if (number.isNullOrEmpty()) return
        all.insert("content://mms/$id/addr".toUri(), ContentValues().apply { put(Mms.Addr.ADDRESS, number); put(Mms.Addr.TYPE, type); put(Mms.Addr.CHARSET, 106); put(Mms.Addr.MSG_ID, id) })
    }

    /** A place in the list from new to old. */
    data class Place(val date: Long = Long.MAX_VALUE, val id: Long = Long.MAX_VALUE)
    companion object {
        /** Messages of the phone itself have no sender, or a word without letters and digits. */
        fun isSender(n: String) = n.any { it.isLetter() || it in '0'..'9' }
        private fun bare(n: String) = n.filter { it.isLetterOrDigit() }.let { if (it.all(Char::isDigit)) it.takeLast(9) else it.uppercase() }
        /** With the code of the country, so that a number is the same whichever way it was written. */
        fun whole(n: String, country: String): String = if (n.any { it.isLetter() } || country.isEmpty()) n else PhoneNumberUtils.formatNumberToE164(n, country.uppercase()) ?: n
    }
}
