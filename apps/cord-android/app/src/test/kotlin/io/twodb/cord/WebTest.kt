package io.twodb.cord

import android.util.Base64
import io.twodb.kit.Ids
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import kotlin.math.abs

/** The same texts, pictures and ids as on the web, which has written `web.json`. */
@RunWith(RobolectricTestRunner::class)
class WebTest {
    private val web = Json.parseToJsonElement(javaClass.getResource("/web.json")!!.readText()).jsonObject
    private val people = web["people"]!!.jsonArray.map { Named(it.jsonObject["id"]!!.jsonPrimitive.content, it.jsonObject["name"]!!.jsonPrimitive.content) }
    private fun rows(name: String) = web[name]!!.jsonArray.map { it.jsonArray }
    private operator fun JsonArray.component1() = this[0].jsonPrimitive.content
    private fun JsonArray.text(i: Int) = this[i].jsonPrimitive.content

    private fun text(m: Mark): String {
        fun all(l: List<Mark>) = l.joinToString("", transform = ::text)
        return when (m) {
            is Mark.Plain -> m.text
            is Mark.Bold -> "‹bold ${all(m.of)}›"
            is Mark.Italic -> "‹italic ${all(m.of)}›"
            is Mark.Strike -> "‹strike ${all(m.of)}›"
            is Mark.Code -> "‹code ${m.text}›"
            is Mark.To -> "‹to ${m.address} ${all(m.of)}›"
            is Mark.At -> "‹at ${m.id}›"
        }
    }
    private fun text(p: Part): String = when (p) {
        is Part.Words -> "P{${p.of.joinToString("", transform = ::text)}}"
        is Part.Block -> "K{${p.text}}"
        is Part.Points -> (p.first?.let { "O$it" } ?: "U") + "{${p.each.joinToString(",") { (when (it.done) { null -> "-"; true -> "[x]"; false -> "[ ]" }) + it.of.joinToString("", transform = ::text) }}}"
    }
    @Test fun markdown() {
        val wrong = rows("marks").mapNotNull { r -> val is_ = Marks.of(r.text(0)).joinToString("", transform = ::text); if (is_ == r.text(1)) null else "${r[0]}\n  web:    ${r.text(1)}\n  kotlin: $is_" }
        assertTrue(wrong.joinToString("\n"), wrong.isEmpty())
    }
    @Test fun names() {
        assertEquals(web["namesOf"]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }, namesOf(people))
        for (r in rows("withIds")) { assertEquals(r.text(1), withIds(r.text(0), people, true)); assertEquals(r.text(2), withIds(r.text(0), people, false)) }
        for (r in rows("withNames")) assertEquals(r.text(1), withNames(withIds(r.text(0), people, true), people))
    }
    @Test fun oneLine() { for (r in rows("plain")) assertEquals(r.text(1), plain(r.text(0)) { id -> people.firstOrNull { it.id == id }?.name ?: "?" }) }
    @Test fun emoji() { for (r in rows("onlyEmoji")) assertEquals(r.text(0), r[1].jsonPrimitive.boolean, onlyEmoji(r.text(0))) }
    @Test fun ids() { for (r in rows("derived")) assertEquals(r.text(2), Ids.derived(r.text(0), r.text(1))) }
    @Test fun loudness() {
        for (r in rows("loudness")) assertEquals(r.text(1), Previews.loudness(r[0].jsonArray.map { it.jsonPrimitive.float }))
        assertEquals(1f, Previews.bars("9".repeat(48))[0])
        for (bad in listOf("", "x", "123", "1".repeat(101), "٣".repeat(48))) assertEquals(bad, emptyList<Float>(), Previews.bars(bad))
    }

    private class Picture(val w: Int, val h: Int, val at: (Double, Double) -> List<Double>)
    /** As in vectors.mjs. */
    private val pictures = listOf(
        Picture(100, 60) { x, y -> listOf(255 * x, 255 * y, 128.0, 255.0) }, Picture(30, 90) { x, y -> listOf(if (x > .5) 255.0 else 0.0, 40.0, 200 * y, 255.0) },
        Picture(64, 64) { x, y -> listOf(250.0, 200 * x, 30.0, if (x + y < 1) 255.0 else 0.0) }, Picture(1, 1) { _, _ -> listOf(10.0, 20.0, 30.0, 255.0) }, Picture(100, 9) { x, _ -> listOf(255 * x, 255 * x, 255 * x, 255.0) },
    )
    @Test fun previews() {
        for ((i, row) in web["previews"]!!.jsonArray.map { it.jsonObject }.withIndex()) {
            val p = pictures[i]
            val argb = IntArray(p.w * p.h) { n ->
                // JavaScript rounds halves to the even one here.
                val (r, g, b, a) = p.at((n % p.w).toDouble() / p.w, (n / p.w).toDouble() / p.h).map { Math.rint(it).toInt() }
                (a shl 24) or (r shl 16) or (g shl 8) or b
            }
            val theirs = row["text"]!!.jsonPrimitive.content
            fun bytes(t: String) = Base64.decode(t, Base64.DEFAULT)
            assertArrayEquals("picture $i", bytes(theirs), bytes(Previews.text(p.w, p.h, argb)))
            val back = Previews.picture(theirs)!!
            assertEquals("picture $i", row["w"]!!.jsonPrimitive.int to row["h"]!!.jsonPrimitive.int, back.width to back.height)
            val rgba = row["rgba"]!!.jsonArray.map { it.jsonPrimitive.int }
            for ((n, c) in back.argb.withIndex()) listOf(c shr 16 and 255, c shr 8 and 255, c and 255, c ushr 24).forEachIndexed { k, v -> assertTrue("picture $i, $n, $k: $v and ${rgba[n * 4 + k]}", abs(v - rgba[n * 4 + k]) <= 1) }
        }
    }
    @Test fun previewsFromStrangers() {
        for (bad in listOf("", "%%%", "AAAA", "A".repeat(500), "AAAAAAAAAAAA", "/////////w", "🎉")) Previews.picture(bad)
        val random = java.util.Random(4)
        repeat(3000) { Previews.picture(Base64.encodeToString(ByteArray(random.nextInt(64)).also(random::nextBytes), Base64.NO_WRAP))?.let { assertTrue(it.width in 1..32 && it.height in 1..32) } }
    }
    private fun depth(l: List<Part>): Int = l.maxOfOrNull { p -> if (p is Part.Points) 1 + (p.each.maxOfOrNull { depth(it.of) } ?: 0) else if (p is Part.Words) deep(p.of) else 1 } ?: 0
    private fun deep(l: List<Mark>): Int = 1 + (l.maxOfOrNull { when (it) { is Mark.Bold -> deep(it.of); is Mark.Italic -> deep(it.of); is Mark.Strike -> deep(it.of); is Mark.To -> deep(it.of); else -> 0 } } ?: 0)
    @Test fun markdownFromStrangers() {
        for (t in listOf("*".repeat(5000), "[".repeat(3000), "- ".repeat(300) + "x", "- ".repeat(20_000), "1. ".repeat(9000) + "x", "**a ".repeat(4000) + "** ".repeat(4000), "* _".repeat(5000), "\t".repeat(30_000) + "x", "- * ".repeat(9000), "`".repeat(999), "<@".repeat(2000), "\u0000\uD83C", "1".repeat(12) + ". x", "[a](http://e.com/" + "(".repeat(500))) {
            val begin = System.nanoTime()
            assertTrue(t.take(9), depth(Marks.of(t)) <= 24)
            assertTrue(t.take(9), System.nanoTime() - begin < 3_000_000_000)
        }
        for (bad in listOf("javascript:alert(1)", "intent://x", "file:///etc", "https://", "https://a b", " https://a.b", "https://a\n.b", "content://x", "tel:1")) assertNull(bad, Marks.safe(bad))
    }
}
