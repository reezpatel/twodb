package io.twodb.cord.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import io.twodb.cord.*
import io.twodb.kit.*

private fun Look.words(marks: List<Mark>, me: String, nameOf: NameOf, press: Boolean, onMention: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    fun add(all: List<Mark>) {
        for (m in all) when (m) {
            is Mark.Plain -> append(m.text)
            is Mark.Bold -> withStyle(SpanStyle(fontWeight = FontWeight(700))) { add(m.of) }
            is Mark.Italic -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { add(m.of) }
            is Mark.Strike -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { add(m.of) }
            is Mark.Code -> withStyle(SpanStyle(fontFamily = Mono, fontSize = .88.em, background = ink.copy(alpha = .07f))) { append(m.text) }
            is Mark.To -> { val s = SpanStyle(textDecoration = TextDecoration.Underline); if (press) withLink(LinkAnnotation.Url(m.address, TextLinkStyles(s))) { add(m.of) } else withStyle(s) { add(m.of) } }
            is Mark.At -> {
                val name = "@" + if (m.id == "all") "all" else nameOf(m.id)
                val mine = m.id == me || m.id == "all"
                val s = SpanStyle(fontWeight = FontWeight(600), color = if (mine) onIon else ink, background = if (mine) ionDeep else ionDeep.copy(alpha = .18f))
                if (press && m.id != "all") withLink(LinkAnnotation.Clickable(m.id, TextLinkStyles(s)) { onMention(m.id) }) { append(name) } else withStyle(s) { append(name) }
            }
        }
    }
    add(marks)
}

/** The text of a message. What others wrote is never more than words, a few marks and safe links. [press]: whether links work. */
@Composable
fun MarksView(text: String, me: String, nameOf: NameOf, press: Boolean, onMention: (String) -> Unit, modifier: Modifier = Modifier) {
    val parts = remember(text) { Marks.of(text) }
    val l = look
    if (onlyEmoji(text)) { Text(text.trim(), modifier, fontSize = 36.sp, lineHeight = 44.sp); return }
    Column(modifier, Arrangement.spacedBy(6.dp)) { Parts(parts, l, me, nameOf, press, onMention) }
}
@Composable
private fun Parts(parts: List<Part>, l: Look, me: String, nameOf: NameOf, press: Boolean, onMention: (String) -> Unit) {
    for (p in parts) when (p) {
        is Part.Words -> Text(l.words(p.of, me, nameOf, press, onMention), style = MaterialTheme.typography.bodyLarge)
        is Part.Block -> Text(p.text, Modifier.background(l.level3, RoundedCornerShape(4.dp)).border(1.dp, l.outline, RoundedCornerShape(4.dp)).horizontalScroll(rememberScrollState()).padding(10.dp), fontFamily = Mono, style = MaterialTheme.typography.bodySmall, softWrap = false)
        is Part.Points -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            p.each.forEachIndexed { i, x ->
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    val sign = when (x.done) { true -> "☑"; false -> "☐"; null -> p.first?.let { "${it + i}." } ?: "•" }
                    Text(sign, if (x.done != null) Modifier.semantics { contentDescription = if (x.done) "Done" else "Not done" } else if (p.first == null) Modifier.clearAndSetSemantics {} else Modifier, style = MaterialTheme.typography.bodyLarge)
                    Column(Modifier.weight(1f, false)) { Parts(x.of, l, me, nameOf, press, onMention) }
                }
            }
        }
    }
}
