package io.twodb.engage.sms

import java.io.ByteArrayOutputStream
import java.nio.charset.Charset

/** The format of MMS on the way from the phone company (OMA MMS encapsulation 1.2 over WSP). Android gives and takes these bytes, and has no public way to read them. */
object Mms1 {
    /** There is a message to be fetched. */
    data class Notice(val transaction: String, val location: String, val from: String?, val subject: String?, val size: Long)
    class Part(val kind: String, val data: ByteArray, /** Of a plain text. */ val text: String?)
    data class Message(val id: String?, val transaction: String?, val from: String?, val to: List<String>, val cc: List<String>, val subject: String?, /** In seconds. */ val date: Long, val parts: List<Part>, /** Why the phone company did not give it. */ val refused: String?)
    class Broken(why: String) : Exception(why)

    /** Null if it is about something else, such as that a message was delivered. */
    fun notice(pdu: ByteArray): Notice? = read(pdu) {
        val h = headers()
        if (h.number(0x8C) != 0x82) null else Notice(h.text(0x98).orEmpty(), h.text(0x83) ?: throw Broken("without an address"), h.sender(), h.text(0x96), h.long(0x8E))
    }
    fun message(pdu: ByteArray): Message = read(pdu) {
        val h = headers()
        val type = h.number(0x8C)
        if (type != 0x80 && type != 0x84) throw Broken("not a message")
        val status = h.number(0x99)
        Message(h.text(0x8B), h.text(0x98), h.sender(), h.texts(0x97), h.texts(0x82), h.text(0x96), h.long(0x85), if (left > 0) parts() else emptyList(), if (status != null && status != 0x80) h.text(0x9A) ?: "error $status" else null)
    }
    /** "It has arrived", so that the phone company does not announce it again. */
    fun gotIt(transaction: String): ByteArray = ByteArrayOutputStream().apply {
        write(byteArrayOf(0x8C.toByte(), 0x83.toByte(), 0x98.toByte())); write(transaction.toByteArray(Charsets.ISO_8859_1)); write(0)
        // Version 1.2, and "retrieved".
        write(byteArrayOf(0x8D.toByte(), 0x92.toByte(), 0x95.toByte(), 0x81.toByte()))
    }.toByteArray()

    private fun <T> read(pdu: ByteArray, how: Reader.() -> T): T = try { Reader(pdu).how() } catch (e: IndexOutOfBoundsException) { throw Broken("cut: ${e.message}") }

    private class Value(val bytes: ByteArray, val text: Boolean, val short: Boolean)
    private class Headers(val all: List<Pair<Int, Value>>) {
        fun of(name: Int) = all.firstOrNull { it.first == name }?.second
        fun number(name: Int) = of(name)?.takeIf { it.short }?.let { it.bytes[0].toInt() and 0xFF }
        fun long(name: Int): Long = of(name)?.takeIf { !it.text && !it.short && it.bytes.size <= 8 }?.bytes?.fold(0L) { n, b -> n shl 8 or (b.toLong() and 0xFF) } ?: 0
        fun text(name: Int) = of(name)?.let(::encoded)
        fun texts(name: Int) = all.filter { it.first == name }.mapNotNull { encoded(it.second) }.map(::number).filter { it.isNotEmpty() }
        /** `80` and the address, or `81` if the company does not say it. */
        fun sender(): String? { val v = of(0x89) ?: return null; if (v.bytes.isEmpty() || v.bytes[0] != 0x80.toByte()) return null; return Reader(v.bytes).run { at = 1; encoded(value()) }?.let(::number)?.ifEmpty { null } }
        /** `+491701234567/TYPE=PLMN` */
        fun number(address: String) = address.substringBefore("/TYPE=").trim()
        fun encoded(v: Value): String? = when {
            v.short -> null
            v.text -> String(v.bytes, Charsets.UTF_8)
            v.bytes.isEmpty() -> null
            else -> Reader(v.bytes).run { val c = value(); val charset = if (c.text) 106 else c.bytes.fold(0) { n, b -> n shl 8 or (b.toInt() and 0xFF) } and (if (c.short) 0x7F else -1); String(bytes.copyOfRange(at, bytes.size), named(charset)).trimEnd('\u0000').removePrefix("\u007F") }
        }.let { it }
    }
    private fun named(n: Int): Charset = when (n) { 4 -> Charsets.ISO_8859_1; 1000, 1013 -> Charsets.UTF_16BE; 1015 -> Charsets.UTF_16; else -> Charsets.UTF_8 }

    private class Reader(val bytes: ByteArray) {
        var at = 0
        val left get() = bytes.size - at
        fun byte() = bytes[at++].toInt() and 0xFF
        fun some(n: Int): ByteArray { if (n < 0 || n > left) throw Broken("cut"); return bytes.copyOfRange(at, at + n).also { at += n } }
        /** A number in groups of 7 bits. */
        fun uint(): Int { var n = 0L; do { val b = byte(); n = n shl 7 or (b and 0x7F).toLong(); if (n > Int.MAX_VALUE) throw Broken("too large") } while (b and 0x80 != 0); return n.toInt() }
        /** The first byte says what follows: a length, a text until 0, or that it is the value itself. */
        fun value(): Value {
            val b = byte()
            return when {
                b < 31 -> Value(some(b), text = false, short = false)
                b == 31 -> Value(some(uint()), text = false, short = false)
                b < 128 -> { at--; Value(text(), text = true, short = false) }
                else -> Value(byteArrayOf(b.toByte()), text = false, short = true)
            }
        }
        private fun text(): ByteArray { val from = at; while (byte() != 0) {}; return bytes.copyOfRange(from, at - 1).let { if (it.isNotEmpty() && it[0] == 0x7F.toByte()) it.copyOfRange(1, it.size) else it } }
        /** Until the content begins. */
        fun headers(): Headers {
            val out = mutableListOf<Pair<Int, Value>>()
            while (left > 0) {
                val name = byte()
                if (name < 0x80) { at--; text(); text(); continue }
                val v = value()
                if (name == 0x84) break
                out += name to v
            }
            return Headers(out)
        }
        fun parts(): List<Part> {
            val n = uint()
            return buildList {
                repeat(n) {
                    val (heads, size) = uint() to uint()
                    val head = Reader(some(heads))
                    val data = some(size)
                    val (kind, charset) = kind(head.value())
                    add(Part(kind, data, if (kind == "text/plain") String(data, named(charset)) else null))
                }
            }
        }
        private fun kind(v: Value): Pair<String, Int> {
            if (v.text) return String(v.bytes, Charsets.UTF_8).lowercase() to 106
            if (v.short) return (KINDS[v.bytes[0].toInt() and 0x7F] ?: OTHER) to 106
            val r = Reader(v.bytes)
            val kind = kind(r.value()).first
            var charset = 106
            // Charset is 1; the others, such as a name, do not matter here.
            while (r.left > 0) { val name = r.byte(); if (r.left == 0) break; val value = r.value(); if (name == 0x81 && !value.text) charset = if (value.short) value.bytes[0].toInt() and 0x7F else value.bytes.fold(0) { a, b -> a shl 8 or (b.toInt() and 0xFF) } }
            return kind to charset
        }
    }
    private const val OTHER = "application/octet-stream"
    private val KINDS = mapOf(0x02 to "text/html", 0x03 to "text/plain", 0x06 to "text/x-vcalendar", 0x07 to "text/x-vcard", 0x1D to "image/gif", 0x1E to "image/jpeg", 0x1F to "image/tiff", 0x20 to "image/png", 0x21 to "image/vnd.wap.wbmp")
}
