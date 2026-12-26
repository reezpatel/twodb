package io.twodb.cord

import android.util.Base64
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.roundToInt

/** Pictures as about 30 letters (ThumbHash) and recordings as digits, as the web makes and reads them. */
object Previews {
    class Small(val width: Int, val height: Int, val argb: IntArray)

    /** Null for whatever is not one of ours. */
    fun picture(preview: String): Small? {
        val h = try { Base64.decode(preview, Base64.DEFAULT) } catch (_: IllegalArgumentException) { return null }
        return if (h.size in 5..60) try { decode(IntArray(h.size) { h[it].toInt() and 255 }) } catch (_: IndexOutOfBoundsException) { null } else null
    }
    private fun decode(hash: IntArray): Small? {
        val h24 = hash[0] or (hash[1] shl 8) or (hash[2] shl 16)
        val h16 = hash[3] or (hash[4] shl 8)
        val alpha = h24 shr 23 != 0
        val wide = h16 shr 15 != 0
        val long = if (alpha) 5 else 7
        val lx = max(3, if (wide) long else h16 and 7)
        val ly = max(3, if (wide) h16 and 7 else long)
        val (l0, p0, q0) = Triple((h24 and 63) / 63f, ((h24 shr 6) and 63) / 31.5f - 1, ((h24 shr 12) and 63) / 31.5f - 1)
        val a0 = if (alpha) (hash[5] and 15) / 15f else 1f
        var at = 0
        val begin = if (alpha) 6 else 5
        fun channel(nx: Int, ny: Int, scale: Float) = buildList {
            for (cy in 0 until ny) { var cx = if (cy > 0) 0 else 1; while (cx * ny < nx * (ny - cy)) { add((((hash[begin + (at shr 1)] shr ((at and 1) shl 2)) and 15) / 7.5f - 1) * scale); at++; cx++ } }
        }
        val l = channel(lx, ly, ((h24 shr 18) and 31) / 31f)
        val p = channel(3, 3, ((h16 shr 3) and 63) / 63f * 1.25f)
        val q = channel(3, 3, ((h16 shr 9) and 63) / 63f * 1.25f)
        val a = if (alpha) channel(5, 5, (hash[5] shr 4) / 15f) else emptyList()
        val header = hash[3] and 7
        if (header == 0) return null
        val ratio = (if (wide) long else header).toFloat() / (if (wide) header else long)
        val w = (if (ratio > 1) 32f else 32 * ratio).roundToInt()
        val h = (if (ratio > 1) 32 / ratio else 32f).roundToInt()
        fun waves(n: Int, i: Int) = FloatArray(7) { cos(PI / n * (i + .5) * it).toFloat() }
        val (fxs, fys) = Array(w) { waves(w, it) } to Array(h) { waves(h, it) }
        fun sum(of: List<Float>, nx: Int, ny: Int, fx: FloatArray, fy: FloatArray): Float {
            var s = 0f
            var j = 0
            for (cy in 0 until ny) { var cx = if (cy > 0) 0 else 1; while (cx * ny < nx * (ny - cy)) { s += of[j++] * fx[cx] * fy[cy] * 2; cx++ } }
            return s
        }
        fun byte(x: Float) = (255 * x.coerceIn(0f, 1f)).toInt()
        return Small(w, h, IntArray(w * h) { i ->
            val (fx, fy) = fxs[i % w] to fys[i / w]
            val ll = l0 + sum(l, lx, ly, fx, fy)
            val pp = p0 + sum(p, 3, 3, fx, fy)
            val qq = q0 + sum(q, 3, 3, fx, fy)
            val aa = if (alpha) a0 + sum(a, 5, 5, fx, fy) else 1f
            val b = ll - 2f / 3 * pp
            val r = (3 * ll - b + qq) / 2
            (byte(aa) shl 24) or (byte(r) shl 16) or (byte(r - qq) shl 8) or byte(b)
        })
    }

    /** At most 100 pixels wide and high. */
    fun text(w: Int, h: Int, argb: IntArray): String {
        require(w in 1..100 && h in 1..100)
        var (r0, g0, b0, a0) = doubleArrayOf(0.0, 0.0, 0.0, 0.0)
        for (c in argb) { val a = (c ushr 24) / 255.0; r0 += a / 255 * (c shr 16 and 255); g0 += a / 255 * (c shr 8 and 255); b0 += a / 255 * (c and 255); a0 += a }
        if (a0 > 0) { r0 /= a0; g0 /= a0; b0 /= a0 }
        val alpha = a0 < w * h
        val most = if (alpha) 5 else 7
        // As in JavaScript, halves go up.
        val lx = max(1, (most * w / max(w, h).toFloat()).roundToInt())
        val ly = max(1, (most * h / max(w, h).toFloat()).roundToInt())
        val (l, p, q, a) = Array(4) { DoubleArray(w * h) }
        for (i in argb.indices) {
            val c = argb[i]
            val x = (c ushr 24) / 255.0
            val r = r0 * (1 - x) + x / 255 * (c shr 16 and 255); val g = g0 * (1 - x) + x / 255 * (c shr 8 and 255); val b = b0 * (1 - x) + x / 255 * (c and 255)
            l[i] = (r + g + b) / 3; p[i] = (r + g) / 2 - b; q[i] = r - g; a[i] = x
        }
        class Channel(val dc: Double, val ac: DoubleArray, val scale: Double)
        fun encode(of: DoubleArray, nx: Int, ny: Int): Channel {
            var dc = 0.0
            var scale = 0.0
            val ac = ArrayList<Double>()
            for (cy in 0 until ny) {
                var cx = 0
                while (cx * ny < nx * (ny - cy)) {
                    val fx = DoubleArray(w) { cos(PI / w * cx * (it + .5)) }
                    var f = 0.0
                    for (y in 0 until h) { val fy = cos(PI / h * cy * (y + .5)); for (x in 0 until w) f += of[x + y * w] * fx[x] * fy }
                    f /= w * h
                    if (cx > 0 || cy > 0) { ac += f; scale = max(scale, abs(f)) } else dc = f
                    cx++
                }
            }
            return Channel(dc, DoubleArray(ac.size) { if (scale > 0) .5 + .5 / scale * ac[it] else ac[it] }, scale)
        }
        val lc = encode(l, max(3, lx), max(3, ly)); val pc = encode(p, 3, 3); val qc = encode(q, 3, 3)
        val ac = if (alpha) encode(a, 5, 5) else null
        fun n(x: Double) = Math.floor(x + .5).toInt()
        val wide = w > h
        val h24 = n(63 * lc.dc) or (n(31.5 + 31.5 * pc.dc) shl 6) or (n(31.5 + 31.5 * qc.dc) shl 12) or (n(31 * lc.scale) shl 18) or ((if (alpha) 1 else 0) shl 23)
        val h16 = (if (wide) ly else lx) or (n(63 * pc.scale) shl 3) or (n(63 * qc.scale) shl 9) or ((if (wide) 1 else 0) shl 15)
        val out = mutableListOf(h24 and 255, h24 shr 8 and 255, h24 shr 16, h16 and 255, h16 shr 8)
        if (ac != null) out += n(15 * ac.dc) or (n(15 * ac.scale) shl 4)
        val all = listOfNotNull(lc, pc, qc, ac).flatMap { it.ac.toList() }.map { n(15 * it) }
        for (i in all.indices step 2) out += all[i] or ((all.getOrNull(i + 1) ?: 0) shl 4)
        return Base64.encodeToString(ByteArray(out.size) { out[it].toByte() }, Base64.NO_WRAP or Base64.NO_PADDING)
    }

    const val BARS = 48
    /** How loud a recording is, as 48 digits. [levels] go from 0 to 1. */
    fun loudness(levels: List<Float>): String {
        if (levels.isEmpty()) return "0".repeat(BARS)
        val bars = List(BARS) { i ->
            val from = i * levels.size / BARS
            val to = max(from + 1, ((i + 1) * levels.size + BARS - 1) / BARS).coerceAtMost(levels.size)
            levels.subList(from, to).max()
        }
        // Most people talk quietly, so the loudest part is the measure.
        val most = max(bars.max(), .02f)
        return bars.joinToString("") { (it / most * 9).roundToInt().toString() }
    }
    private val DIGITS = Regex("\\d{8,100}")
    fun bars(preview: String): List<Float> = if (DIGITS.matches(preview)) preview.map { (it - '0') / 9f } else emptyList()
}
