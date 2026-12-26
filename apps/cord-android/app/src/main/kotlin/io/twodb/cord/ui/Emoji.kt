package io.twodb.cord.ui

import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import androidx.compose.ui.unit.sp
import io.twodb.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class Emoji(val text: String, val group: Int, val label: String, val tags: List<String>)
/** The groups of Unicode, with the names of the web. */
private val GROUPS = listOf(0 to "Smileys", 1 to "People", 3 to "Animals and nature", 4 to "Food", 5 to "Travel", 6 to "Activities", 7 to "Things", 8 to "Signs", 9 to "Flags")

object Emojis {
    private var all: List<Emoji>? = null
    fun read(lines: Sequence<String>) = lines.mapNotNull { l -> l.split('\t').takeIf { it.size >= 3 }?.let { Emoji(it[0], it[1].toInt(), it[2], it.getOrElse(3) { "" }.split(' ').filter(String::isNotEmpty)) } }.toList()
    /** Only those that the phone can draw. */
    suspend fun load(context: Context): List<Emoji> = all ?: withContext(Dispatchers.IO) {
        val paint = android.graphics.Paint()
        context.assets.open("emoji.tsv").bufferedReader().useLines(::read).filter { paint.hasGlyph(it.text) }
    }.also { all = it }
    fun find(all: List<Emoji>, text: String): List<Emoji> {
        val words = text.trim().lowercase().split(Regex("\\s+"))
        return all.filter { e -> words.all { w -> e.label.lowercase().split(Regex("[^a-z0-9]+")).any { it.startsWith(w) } || e.tags.any { it.startsWith(w) } } }.take(160)
    }
    private fun kept(c: Context) = c.getSharedPreferences("cord", Context.MODE_PRIVATE)
    fun recent(c: Context): List<String> = kept(c).getString("emoji", null)?.split(' ')?.filter { it.isNotEmpty() } ?: emptyList()
    fun used(c: Context, emoji: String) = kept(c).edit { putString("emoji", (listOf(emoji) + recent(c).filter { it != emoji }).take(16).joinToString(" ")) }
}

/** All emoji, by group and with a search. [first] are offered above all others. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EmojiSheet(onClose: () -> Unit, first: List<String> = emptyList(), onPick: (String) -> Unit) = ModalBottomSheet(onClose, containerColor = look.level3) {
    val context = LocalContext.current
    val all by produceState(emptyList<Emoji>()) { value = Emojis.load(context) }
    var text by remember { mutableStateOf("") }
    val recent = remember { (first + Emojis.recent(context)).distinct() }
    val groups = remember(all, text) {
        if (text.isNotBlank()) listOf("Found" to Emojis.find(all, text)) else listOf("Used last" to recent.map { r -> all.firstOrNull { it.text == r } ?: Emoji(r, 0, r, emptyList()) }).filter { it.second.isNotEmpty() } + GROUPS.map { (g, name) -> name to all.filter { it.group == g } }
    }
    SearchField(text, { text = it }, "Find an emoji", "Find an emoji", Modifier.padding(horizontal = 16.dp))
    LazyVerticalGrid(GridCells.Adaptive(48.dp), Modifier.fillMaxWidth().heightIn(min = 320.dp).padding(horizontal = 8.dp)) {
        for ((name, some) in groups) {
            item(name, { GridItemSpan(maxLineSpan) }) { Text(name, Modifier.padding(horizontal = 8.dp, vertical = 6.dp).semantics { heading() }, look.muted, style = MaterialTheme.typography.labelMedium) }
            if (some.isEmpty() && text.isNotBlank()) item("none", { GridItemSpan(maxLineSpan) }) { Text("Nothing found", Modifier.padding(8.dp), look.muted) }
            items(some.size) { i ->
                val e = some[i]
                Box(Modifier.size(48.dp).clickable(role = Role.Button) { Emojis.used(context, e.text); onPick(e.text) }.semantics { contentDescription = e.label }, contentAlignment = Alignment.Center) { Text(e.text, fontSize = 26.sp, lineHeight = 34.sp) }
            }
        }
    }
}
