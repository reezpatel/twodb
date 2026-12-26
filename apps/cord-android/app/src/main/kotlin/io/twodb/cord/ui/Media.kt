package io.twodb.cord.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*

/** What a file that is not on the server yet waits for. */
fun uploadText(u: Upload): String = when (u.state) {
    "uploading" -> if (u.size > 0) "${100 * u.sent / u.size} %" else "Sending"
    "no_space" -> "The workspace is full"
    "failed" -> u.error?.message ?: "Not sent"
    else -> "Waits for the network"
}
/** Whether it can be opened here. One's own can, also before it is sent. */
@Composable
fun canOpen(a: Attachment, mine: Boolean): Boolean { val uploads by cord.store.uploads.collectAsState(); return a.arrived || mine && a.file != null || uploads.containsKey(a.file) }

/** A picture or video in a chat. */
@Composable
fun Tile(a: Attachment, mine: Boolean, side: Int, modifier: Modifier = Modifier, more: Int = 0, onOpen: () -> Unit) {
    val c = cord
    val doing = rememberDoing()
    val uploads by c.store.uploads.collectAsState()
    val upload = a.file?.let(uploads::get)
    val there = canOpen(a, mine)
    val picture by rememberPicture(c.pictures, a.at.takeIf { there && isPicture(a.kind) }, versionOf(a, "small"), side, c.store.live.collectAsState().value)
    val blur = remember(a.preview) { blurred(a.preview) }
    val video = isVideo(a.kind)
    val label = (if (video) "Video" else "Picture") + ", ${a.name}" + if (!there) ", not here yet" else ""
    Box(modifier.background(look.level2).clickable(there, onClickLabel = "Open", onClick = onOpen).semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        val shown = picture ?: blur
        if (shown != null) Image(shown, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        if (video) Icon(Icons.Play, null, Modifier.size(44.dp).background(Color.Black.copy(alpha = .5f), CircleShape).padding(12.dp), tint = Color.White)
        val note = if (!there) "Not here yet" else if (upload != null) uploadText(upload) else if (video) a.millis?.let(::clock) else null
        if (note != null) Text(note, Modifier.align(Alignment.BottomStart).padding(6.dp).background(Color.Black.copy(alpha = .55f), CircleShape).padding(horizontal = 8.dp, vertical = 2.dp), Color.White, style = MaterialTheme.typography.labelMedium)
        if (upload?.state == "failed") IconButton("Send ${a.name} again", Icons.RotateCw, { doing.run { retry(a) } }, Modifier.background(Color.Black.copy(alpha = .5f), CircleShape), tint = Color.White)
        if (more > 0) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = .5f)), contentAlignment = Alignment.Center) { Text("+$more", color = Color.White, style = MaterialTheme.typography.headlineSmall) }
    }
}
/** Pictures and videos in a grid, everything else below. */
@Composable
fun Attachments(info: MessageInfo, mine: Boolean, onOpen: (Attachment) -> Unit) {
    val (media, others) = remember(info.attachments) { info.attachments.partition { it.isMedia } }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        when (media.size) {
            0 -> {}
            1 -> media[0].let { a ->
                val ratio = if ((a.width ?: 0) > 0 && (a.height ?: 0) > 0) (a.width!!.toFloat() / a.height!!).coerceIn(.6f, 2.2f) else 1.3f
                Tile(a, mine, 900, Modifier.widthIn(max = 300.dp).fillMaxWidth().aspectRatio(ratio)) { onOpen(a) }
            }
            else -> media.take(4).chunked(2).forEach { row ->
                Row(Modifier.widthIn(max = 300.dp), Arrangement.spacedBy(2.dp)) { for (a in row) Tile(a, mine, 500, Modifier.weight(1f).aspectRatio(if (row.size == 1) 2f else 1f), if (a === media[minOf(3, media.size - 1)] && media.size > 4) media.size - 4 else 0) { onOpen(a) } }
            }
        }
        for (a in others) FileRow(a, mine, Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
    }
}

/** Asks where to save it. */
@Composable
fun rememberSave(): (Attachment) -> Unit {
    val c = cord
    val doing = rememberDoing()
    var wanted by remember { mutableStateOf<Attachment?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { to: Uri? -> val a = wanted; if (to != null && a != null) doing.run("Saved") { c.files.save(c.w, a, to) } }
    val toasts = LocalToasts.current
    return { a -> wanted = a; try { ask.launch(a.name) } catch (_: android.content.ActivityNotFoundException) { toasts.say("This phone has no app to save files.") } }
}
@Composable
fun FileRow(a: Attachment, mine: Boolean, modifier: Modifier = Modifier) {
    val doing = rememberDoing()
    val save = rememberSave()
    val uploads by cord.store.uploads.collectAsState()
    val upload = a.file?.let(uploads::get)
    val there = canOpen(a, mine)
    Row(modifier.widthIn(max = 300.dp).fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(look.level2).clickable(there, onClickLabel = "Save") { save(a) }.padding(start = 10.dp).heightIn(min = 52.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Icon(Icons.File, null, Modifier.size(22.dp), tint = look.muted)
        Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
            Text(a.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight(500), maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Text(sizeText(a.size) + if (upload != null) " · ${uploadText(upload)}" else if (!there) " · Not here yet" else "", color = if (upload?.state == "failed") look.danger else look.muted, style = MaterialTheme.typography.bodySmall)
        }
        if (upload?.state == "failed") IconButton("Send ${a.name} again", Icons.RotateCw, { doing.run { retry(a) } }) else if (there) IconButton("Save ${a.name}", Icons.Download, { save(a) }) else Spacer(Modifier.width(10.dp))
    }
}

/** A voice message. */
@Composable
fun VoiceView(a: Attachment, mine: Boolean, modifier: Modifier = Modifier) {
    val c = cord
    val toasts = LocalToasts.current
    val now by c.player.state.collectAsState()
    val mineNow = now?.takeIf { it.id == a.id }
    val there = canOpen(a, mine)
    val left = LocalLayoutDirection.current == LayoutDirection.Rtl
    val length = mineNow?.length?.takeIf { it > 0 } ?: a.millis ?: 0
    val at = mineNow?.at ?: 0
    Row(modifier.widthIn(min = 220.dp, max = 300.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(if (mineNow?.playing == true) "Pause" else "Play the voice message", if (mineNow?.playing == true) Icons.Pause else Icons.Play, { c.player.press(a, toasts::say) }, enabled = there && mineNow?.loading != true, solid = true)
        Loudness(remember(a.preview) { Previews.bars(a.preview).ifEmpty { List(Previews.BARS) { .1f } } }, if (length > 0) at.toFloat() / length else 0f, Modifier.weight(1f).height(32.dp).padding(horizontal = 6.dp).semantics {
            contentDescription = "Voice message, ${clock(length)}"
            if (mineNow != null) { progressBarRangeInfo = ProgressBarRangeInfo(at.toFloat(), 0f..length.toFloat().coerceAtLeast(1f)); setProgress { c.player.seek(a.id, it / length.coerceAtLeast(1)); true } }
        }.pointerInput(a.id, left) { detectTapGestures { p -> c.player.seek(a.id, (p.x / size.width).let { if (left) 1 - it else it }) } })
        if (mineNow?.playing == true) Text(if (mineNow.fast) "1.6×" else "1×", Modifier.clip(CircleShape).clickable(onClickLabel = "Change the speed") { c.player.faster() }.padding(horizontal = 8.dp, vertical = 14.dp), style = MaterialTheme.typography.labelMedium)
        Text(if (!there) "Not here yet" else clock(if (mineNow != null) at else length), Modifier.padding(horizontal = 6.dp), look.muted, style = MaterialTheme.typography.bodySmall)
    }
}
@Composable
fun Loudness(bars: List<Float>, part: Float, modifier: Modifier = Modifier) {
    val (on, off) = look.ionDeep to look.strongOutline
    val back = LocalLayoutDirection.current == LayoutDirection.Rtl
    Canvas(modifier) {
        val step = size.width / bars.size
        bars.forEachIndexed { i, b ->
            val h = (size.height * b).coerceAtLeast(3f)
            val x = if (back) size.width - (i + 1) * step else i * step
            drawRoundRect(if ((i + .5f) / bars.size < part) on else off, Offset(x, (size.height - h) / 2), Size(step * .6f, h), CornerRadius(step))
        }
    }
}
