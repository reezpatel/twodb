package io.twodb.engage.sms

import java.io.ByteArrayOutputStream
import java.io.File

/** One encrypted attachment, copied to the private exchange folder only while Android sends it. */
data class MmsPart(val path: String, val kind: String)

/** An outgoing MMS, independent of Android and of a workspace so that its bytes can be tested. */
data class MmsSend(val id: String, val at: Long, val to: List<String>, val text: String, val parts: List<MmsPart>) {
    init {
        require(to.isNotEmpty() && to.all { it.isNotBlank() }) { "An MMS needs a recipient." }
        require(text.isNotBlank() || parts.isNotEmpty()) { "An MMS cannot be empty." }
        require(parts.size <= 20) { "An MMS can have up to 20 attachments." }
        require(parts.all { it.kind.lowercase() in KINDS && File(it.path).length() in 1..LARGEST }) { "These attachments cannot be sent as MMS." }
        require(parts.sumOf { File(it.path).length() } + text.toByteArray().size <= LARGEST) { "An MMS can have up to 1 MiB of text and attachments." }
    }

    /** OMA MMS SendReq, with a multipart body accepted by SmsManager.sendMultimediaMessage. */
    fun pdu(): ByteArray = ByteArrayOutputStream().apply {
        text(0x8C, byteArrayOf(0x80.toByte()))
        text(0x98, id.toByteArray())
        text(0x8D, byteArrayOf(0x92.toByte()))
        number(0x85, at / 1000)
        to.forEach { text(0x97, address(it)) }
        text(0x89, byteArrayOf(0x81.toByte()))
        // multipart/related; no SMIL is required: the body is ordered text followed by media.
        val body = mutableListOf<Pair<ByteArray, ByteArray>>()
        if (text.isNotBlank()) body += contentType("text/plain", utf8 = true) to text.toByteArray(Charsets.UTF_8)
        parts.forEach { body += contentType(it.kind) to File(it.path).readBytes() }
        val multipart = ByteArrayOutputStream().apply {
            write("application/vnd.wap.multipart.related".toByteArray()); write(0)
            uint(body.size)
            body.forEach { (head, data) -> uint(head.size); uint(data.size); write(head); write(data) }
        }.toByteArray()
        // In WSP the multipart body is inside the Content-Type value's length.
        write(0x84); write(if (multipart.size < 31) multipart.size else 31)
        if (multipart.size >= 31) uint(multipart.size)
        write(multipart)
    }.toByteArray()

    companion object {
        const val LARGEST = 1_048_576L
        val KINDS = setOf("image/jpeg", "image/png", "image/gif")
        private fun address(number: String) = "$number/TYPE=PLMN".toByteArray()
        private fun ByteArrayOutputStream.text(field: Int, value: ByteArray) { write(field); write(value); write(0) }
        private fun ByteArrayOutputStream.number(field: Int, value: Long) {
            require(value >= 0)
            val bytes = ByteArray(8)
            var left = value
            for (i in 7 downTo 0) { bytes[i] = (left and 0xff).toByte(); left = left ushr 8 }
            val first = bytes.indexOfFirst { it != 0.toByte() }.takeIf { it >= 0 } ?: 7
            write(field); write(8 - first); write(bytes, first, 8 - first)
        }
        private fun ByteArrayOutputStream.uint(value: Int) {
            require(value >= 0)
            val groups = mutableListOf(value and 0x7f)
            var left = value ushr 7
            while (left > 0) { groups += (left and 0x7f) or 0x80; left = left ushr 7 }
            groups.asReversed().forEach(::write)
        }
        private fun contentType(kind: String, utf8: Boolean = false): ByteArray {
            val value = kind.lowercase().toByteArray()
            val params = if (utf8) byteArrayOf(0x83.toByte(), 0x81.toByte(), 0xEA.toByte()) else byteArrayOf()
            val all = value + 0 + params
            return if (all.size < 31) byteArrayOf(all.size.toByte()) + all else byteArrayOf(31) + uintBytes(all.size) + all
        }
        private fun uintBytes(value: Int): ByteArray = ByteArrayOutputStream().apply { uint(value) }.toByteArray()
    }
}

