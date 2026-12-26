package io.twodb.kit

import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom

/** Ids as TwoDB makes them: 26 letters, first the time. */
object Ids {
    private const val LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    private val random = SecureRandom()
    private var last = BigInteger.ZERO

    private fun text(n: BigInteger) = String(CharArray(26) { LETTERS[n.shiftRight((25 - it) * 5).toInt() and 31] })
    /** In order, also within the same millisecond. */
    @Synchronized
    fun new(now: Long = System.currentTimeMillis()): String {
        val fresh = BigInteger.valueOf(now and 0xFFFF_FFFF_FFFF).shiftLeft(80).or(BigInteger(80, random))
        last = if (fresh.shiftRight(80) > last.shiftRight(80)) fresh else last + BigInteger.ONE
        return text(last)
    }
    /** The same as `Id::derived` in Rust. */
    fun derived(name: String, key: String): String {
        val hash = MessageDigest.getInstance("SHA-256").run {
            update(ByteBuffer.allocate(8).putLong(name.toByteArray().size.toLong()).array())
            update(name.toByteArray())
            digest(key.toByteArray())
        }
        return text(BigInteger(1, hash.copyOf(10)))
    }
    fun good(text: String?) = text != null && text.length == 26 && text[0] in '0'..'7' && text.all { it in LETTERS }
}
