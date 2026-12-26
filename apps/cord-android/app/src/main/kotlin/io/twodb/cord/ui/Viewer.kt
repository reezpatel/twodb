package io.twodb.cord.ui

import android.media.MediaPlayer
import android.util.Log
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import io.twodb.cord.*
import io.twodb.kit.*
import kotlinx.coroutines.delay

/** Pictures and videos over the whole screen, with those before and after. */
@Composable
fun Viewer(start: Attachment, all: List<Pair<Attachment, Message>>, onClose: () -> Unit) {
    val c = cord
    val show = rememberShows()
    val save = rememberSave()
    val list = remember { all.ifEmpty { listOf() } }
    val pager = rememberPagerState(list.indexOfFirst { it.first.id == start.id }.coerceAtLeast(0)) { list.size.coerceAtLeast(1) }
    BackHandler { onClose() }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        HorizontalPager(pager, Modifier.fillMaxSize(), key = { list.getOrNull(it)?.first?.id ?: start.id }) { i ->
            val a = list.getOrNull(i)?.first ?: start
            if (isVideo(a.kind)) Film(a, pager.settledPage == i) else Zoomed(a)
        }
        val (a, m) = list.getOrNull(pager.currentPage) ?: (start to null)
        Row(Modifier.fillMaxWidth().background(Color.Black.copy(alpha = .5f)).statusBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton("Close", Icons.X, onClose, tint = Color.White)
            Column(Modifier.weight(1f).padding(horizontal = 6.dp)) {
                Text(if (m == null) a.name else if (m.sender_id == c.store.me) "You" else c.store.nameOf(m.sender_id), color = Color.White, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (m != null) Text("${show.full(m.sent_at)} · ${a.name}", color = Color.White.copy(alpha = .8f), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            }
            if (canOpen(a, m?.sender_id == c.store.me)) IconButton("Save ${a.name}", Icons.Download, { save(a) }, tint = Color.White)
        }
    }
}

@Composable
private fun Zoomed(a: Attachment) {
    val c = cord
    val live by c.store.live.collectAsState()
    val picture by rememberPicture(c.pictures, a.at, versionOf(a, "large"), 2048, live)
    val blur = remember(a.preview) { blurred(a.preview) }
    var scale by remember { mutableFloatStateOf(1f) }
    var moved by remember { mutableStateOf(Offset.Zero) }
    var late by remember { mutableStateOf(false) }
    LaunchedEffect(a.id) { delay(3000); late = true }
    Box(
        Modifier.fillMaxSize().semantics { contentDescription = "Picture, ${a.name}" }
            .pointerInput(a.id) { detectTapGestures(onDoubleTap = { at -> if (scale > 1f) { scale = 1f; moved = Offset.Zero } else { scale = 2.5f; moved = (Offset(size.width / 2f, size.height / 2f) - at) * 1.5f } }) }
            .pointerInput(a.id) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val e = awaitPointerEvent()
                        // With one finger and nothing enlarged, it is a step to the next picture.
                        if (e.changes.count { it.pressed } > 1 || scale > 1f) {
                            scale = (scale * e.calculateZoom()).coerceIn(1f, 6f)
                            val far = Offset(size.width * (scale - 1) / 2, size.height * (scale - 1) / 2)
                            val to = moved + e.calculatePan()
                            moved = Offset(to.x.coerceIn(-far.x, far.x), to.y.coerceIn(-far.y, far.y))
                            e.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (e.changes.any { it.pressed })
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        val shown = picture ?: blur
        if (shown != null) Image(shown, null, Modifier.fillMaxSize().graphicsLayer { scaleX = scale; scaleY = scale; translationX = moved.x; translationY = moved.y }, contentScale = ContentScale.Fit)
        if (picture == null) { if (late) Text("It cannot be shown now.", color = Color.White) else CircularProgressIndicator(Modifier.size(28.dp), Color.White, strokeWidth = 2.dp) }
    }
}

/** Reads only what it plays, and decrypts it in memory. Nothing is written to the phone. */
@Composable
private fun Film(a: Attachment, front: Boolean) {
    val c = cord
    val seen by c.kit.onScreen.collectAsState()
    var player by remember { mutableStateOf<MediaPlayer?>(null) }
    var holder by remember { mutableStateOf<SurfaceHolder?>(null) }
    var ready by remember { mutableStateOf(false) }
    var playing by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf<String?>(null) }
    var at by remember { mutableIntStateOf(0) }
    var ratio by remember { mutableFloatStateOf(if ((a.width ?: 0) > 0 && (a.height ?: 0) > 0) a.width!!.toFloat() / a.height!! else 16f / 9) }
    val from = a.at
    LaunchedEffect(a.id, front) {
        if (!front || from == null) return@LaunchedEffect
        val file = try { c.w.openFile(from.table, listOf(from.key), from.file, "original") } catch (e: BridgeException) { failed = e.reason; return@LaunchedEffect }
        val p = MediaPlayer()
        try {
            c.player.pause()
            p.setOnPreparedListener { ready = true; playing = true; it.start() }
            p.setOnVideoSizeChangedListener { _, w, h -> if (w > 0 && h > 0) ratio = w.toFloat() / h }
            p.setOnCompletionListener { playing = false }
            p.setOnErrorListener { _, what, extra -> Log.i(LOG, "video: $what $extra"); failed = "This phone cannot play this video."; ready = false; true }
            p.setDataSource(BridgeSource(file))
            holder?.let(p::setDisplay)
            p.prepareAsync()
            player = p
            while (true) { delay(250); if (ready) at = p.currentPosition }
        } catch (e: java.io.IOException) { Log.i(LOG, "video: $e"); failed = "This phone cannot play this video." } finally { player = null; ready = false; playing = false; p.release(); file.close() }
    }
    LaunchedEffect(seen) { if (!seen && ready) { player?.pause(); playing = false } }
    Column(Modifier.fillMaxSize().navigationBarsPadding(), Arrangement.Center, Alignment.CenterHorizontally) {
        Box(Modifier.weight(1f).fillMaxWidth().semantics { contentDescription = "Video, ${a.name}" }, Alignment.Center) {
            if (front) AndroidView({ context ->
                SurfaceView(context).apply {
                    getHolder().addCallback(object : SurfaceHolder.Callback {
                        override fun surfaceCreated(h: SurfaceHolder) { holder = h; player?.setDisplay(h) }
                        override fun surfaceChanged(h: SurfaceHolder, format: Int, width: Int, height: Int) {}
                        override fun surfaceDestroyed(h: SurfaceHolder) { holder = null; player?.setDisplay(null) }
                    })
                }
            }, Modifier.aspectRatio(ratio))
            failed?.let { Text(it, color = Color.White) } ?: if (!ready) CircularProgressIndicator(Modifier.size(28.dp), Color.White, strokeWidth = 2.dp) else Unit
        }
        val p = player
        if (ready && p != null) Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(if (playing) "Pause" else "Play", if (playing) Icons.Pause else Icons.Play, { if (playing) p.pause() else p.start(); playing = !playing }, tint = Color.White)
            val length = p.duration.coerceAtLeast(1)
            Slider(at.toFloat(), { at = it.toInt(); p.seekTo(at.toLong(), MediaPlayer.SEEK_CLOSEST) }, Modifier.weight(1f).padding(horizontal = 8.dp).semantics { contentDescription = "Where in the video" }, valueRange = 0f..length.toFloat(), colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = Color.White, inactiveTrackColor = Color.Gray))
            Text("${clock(at.toLong())} / ${clock(length.toLong())}", color = Color.White, style = MaterialTheme.typography.bodySmall)
        }
    }
}
