package io.twodb.cord

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Rect
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.annotation.OptIn
import androidx.core.content.FileProvider
import androidx.core.graphics.createBitmap
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.*
import io.twodb.kit.*
import kotlinx.coroutines.*
import java.io.File
import java.io.IOException
import kotlin.coroutines.resume

const val LARGEST = 100L * 1024 * 1024
const val MOST_FILES = 30
/** Large enough for any screen, and about a tenth of what a camera gives. */
private const val SIDE = 2048

class NoFile(val reason: String) : Exception(reason)

/** Makes files ready to be sent. They are copied into the cache of the app, as another app may take its file away. */
class Files(private val context: Context) {
    private val folder = File(context.cacheDir, "sending").apply { mkdirs() }
    /** What an earlier run of the app has left. What is waiting to be sent is encrypted elsewhere. */
    fun clean() {
        folder.listFiles()?.forEach { if (it.isFile) it.delete() }
        // The camera may be open right now, and have ended this app for its memory.
        File(folder, "camera").listFiles()?.forEach { if (it.lastModified() < System.currentTimeMillis() - 3_600_000) it.delete() }
    }
    fun new(end: String) = File(folder, "${Ids.new()}.$end")
    /** For the camera app to write into. */
    fun camera(end: String): Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", File(folder, "camera").apply { mkdirs() }.resolve("${Ids.new()}.$end"))

    /** [smaller]: pictures and videos lose what nobody sees, and pictures the place where they were taken. */
    suspend fun take(uri: Uri, smaller: Boolean): NewFile = withContext(Dispatchers.IO) {
        try {
            // Only what another app offers. A path of our own files could come from anywhere.
            if (uri.scheme != "content") throw NoFile("This file cannot be read.")
            val (name, size) = look(uri)
            val kind = plainKind(context.contentResolver.getType(uri) ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()))
            if (smaller && isPicture(kind) && kind != "image/gif") picture(uri, name)?.let { return@withContext it }
            if (smaller && isVideo(kind)) video(uri, name)?.let { return@withContext it }
            if (size > LARGEST) throw NoFile(TOO_LARGE)
            val file = new("bin")
            copy(uri, file)
            describe(NewFile(Ids.new(), file.path, name, kind, file.length()))
        } catch (e: IOException) { Log.i(LOG, "file: $e"); throw NoFile("This file cannot be read.")
        } catch (e: CancellationException) { throw e
        // The app that offers it can fail in any way, and that arrives here.
        } catch (e: RuntimeException) { Log.i(LOG, "file: $e"); throw NoFile("This file cannot be read.") }
    }
    private fun look(uri: Uri): Pair<String, Long> = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst()) plainName(c.getString(0)) to (if (c.isNull(1)) 0 else c.getLong(1)) else null
    } ?: ("File" to 0)
    private fun copy(uri: Uri, to: File) {
        var all = 0L
        (context.contentResolver.openInputStream(uri) ?: throw IOException("nothing there")).use { from ->
            to.outputStream().use { out ->
                val some = ByteArray(1 shl 16)
                while (true) {
                    val n = from.read(some)
                    if (n < 0) break
                    all += n
                    // Not every app says how large its file is.
                    if (all > LARGEST) { to.delete(); throw NoFile(TOO_LARGE) }
                    out.write(some, 0, n)
                }
            }
        }
        if (all == 0L) { to.delete(); throw NoFile(TOO_LARGE) }
    }
    private fun picture(uri: Uri, name: String): NewFile? {
        val b = try { decode(uri, SIDE) } catch (e: IOException) { Log.i(LOG, "picture: $e"); return null }
        // A picture of the screen has sharp edges and few colors, and stays small as PNG.
        val alpha = b.hasAlpha()
        val file = new(if (alpha) "webp" else "jpg")
        file.outputStream().use { @Suppress("DEPRECATION") b.compress(if (alpha) Bitmap.CompressFormat.WEBP else Bitmap.CompressFormat.JPEG, 85, it) }
        return NewFile(Ids.new(), file.path, name.substringBeforeLast('.') + if (alpha) ".webp" else ".jpg", if (alpha) "image/webp" else "image/jpeg", file.length(), b.width.toLong(), b.height.toLong(), preview = previewOf(b))
    }
    private fun decode(uri: Uri, side: Int): Bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { d, info, _ ->
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val part = side.toFloat() / maxOf(info.size.width, info.size.height)
        if (part < 1) d.setTargetSize(maxOf(1, (info.size.width * part).toInt()), maxOf(1, (info.size.height * part).toInt()))
    }
    private suspend fun video(uri: Uri, name: String): NewFile? {
        val file = new("mp4")
        if (!smallerVideo(uri, file)) { file.delete(); return null }
        // Short or simple ones are often smaller as they are.
        if (look(uri).second in 1..<file.length() && playsEverywhere(uri)) { file.delete(); return null }
        if (file.length() > LARGEST) { file.delete(); throw NoFile(TOO_LARGE) }
        return describe(NewFile(Ids.new(), file.path, name.substringBeforeLast('.') + ".mp4", "video/mp4", file.length()))
    }
    /** H.264 in an MP4 file: browsers and all phones can show it. */
    private fun playsEverywhere(uri: Uri): Boolean = context.contentResolver.getType(uri) == "video/mp4" && MediaExtractor().run {
        try {
            setDataSource(context, uri, null)
            (0 until trackCount).map { getTrackFormat(it).getString(MediaFormat.KEY_MIME).orEmpty() }.filter { it.startsWith("video/") }.let { it.isNotEmpty() && it.all { k -> k == MediaFormat.MIMETYPE_VIDEO_AVC } }
        } catch (e: IOException) { Log.i(LOG, "video: $e"); false } finally { release() }
    }
    /** With the video chip of the phone. False if this phone cannot do it; then it is sent as it is. */
    @OptIn(UnstableApi::class)
    private suspend fun smallerVideo(from: Uri, to: File): Boolean = withContext(Dispatchers.Main) {
        withTimeoutOrNull(10 * 60_000L) {
            suspendCancellableCoroutine { done ->
                val t = Transformer.Builder(context).setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC).addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, exportResult: ExportResult) { if (done.isActive) done.resume(true) }
                    override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) { Log.i(LOG, "video: $exportException"); if (done.isActive) done.resume(false) }
                }).build()
                done.invokeOnCancellation { MainScope().launch { t.cancel() } }
                val item = EditedMediaItem.Builder(MediaItem.fromUri(from)).setEffects(Effects(emptyList(), listOf(Presentation.createForShortSide(720)))).build()
                try { t.start(item, to.path) } catch (e: RuntimeException) { Log.i(LOG, "video: $e"); if (done.isActive) done.resume(false) }
            }
        } ?: false
    }
    /** How large its picture is, how long it takes, and how it looks blurred. What cannot be read is only a file. */
    private fun describe(f: NewFile): NewFile = try {
        when {
            isPicture(f.kind) -> decode(Uri.fromFile(File(f.path)), 512).let { small ->
                var (w, h) = small.width to small.height
                ImageDecoder.decodeDrawable(ImageDecoder.createSource(File(f.path))) { d, info, _ -> w = info.size.width; h = info.size.height; d.setTargetSize(1, 1) }
                f.copy(width = w.toLong(), height = h.toLong(), preview = previewOf(small))
            }
            isVideo(f.kind) -> MediaMetadataRetriever().run {
                setDataSource(f.path)
                val turned = (number(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) ?: 0) % 180 != 0L
                val (w, h) = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH) to number(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
                val first = getFrameAtTime(0)
                f.copy(width = if (turned) h else w, height = if (turned) w else h, millis = number(MediaMetadataRetriever.METADATA_KEY_DURATION), preview = first?.let(::previewOf).orEmpty()).also { release() }
            }
            else -> f
        }
    } catch (e: IOException) { Log.i(LOG, "describe: $e"); f } catch (e: RuntimeException) { Log.i(LOG, "describe: $e"); f }
    private fun MediaMetadataRetriever.number(key: Int) = extractMetadata(key)?.toLongOrNull()

    /** For a person or group: at most 640 pixels, cut to a square, as it is only shown small. */
    suspend fun face(uri: Uri): NewFile = withContext(Dispatchers.IO) {
        try {
            if (uri.scheme != "content") throw NoFile(NO_PICTURE)
            val b = decode(uri, 1600)
            val side = minOf(b.width, b.height)
            val size = minOf(640, side)
            val out = createBitmap(size, size)
            Canvas(out).run {
                // Transparent parts would become black.
                drawColor(Color.WHITE)
                val (x, y) = (b.width - side) / 2 to (b.height - side) / 2
                drawBitmap(b, Rect(x, y, x + side, y + side), Rect(0, 0, size, size), android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG))
            }
            val file = new("jpg")
            file.outputStream().use { out.compress(Bitmap.CompressFormat.JPEG, 88, it) }
            NewFile(Ids.new(), file.path, "picture.jpg", "image/jpeg", file.length())
        } catch (e: IOException) { Log.i(LOG, "face: $e"); throw NoFile(NO_PICTURE) } catch (e: CancellationException) { throw e } catch (e: RuntimeException) { Log.i(LOG, "face: $e"); throw NoFile(NO_PICTURE) }
    }

    /** Writes a file of a message to a place that the user has chosen. */
    @SuppressLint("Recycle")
    suspend fun save(w: WorkspaceBridge, a: Attachment, to: Uri) = withContext(Dispatchers.IO) {
        val at = a.at ?: throw BridgeException("file.unreadable", "This file cannot be read.")
        try {
            w.openFile(at.table, listOf(at.key), at.file, "original").use { f ->
                (context.contentResolver.openOutputStream(to) ?: throw IOException("nowhere")).use { out ->
                    var from = 0L
                    while (true) { val some = f.read(from, 1 shl 18); if (some.isEmpty()) break; out.write(some); from += some.size }
                }
            }
        } catch (e: IOException) { Log.i(LOG, "save: $e"); throw BridgeException("file.unwritable", "The file could not be saved there.") }
    }

    companion object {
        const val TOO_LARGE = "A file can have up to 100 MB, and cannot be empty."
        const val NO_PICTURE = "This is not a picture that can be shown."
        fun previewOf(b: Bitmap): String {
            val part = 100f / maxOf(b.width, b.height)
            val (w, h) = maxOf(1, minOf(100, (b.width * part).toInt())) to maxOf(1, minOf(100, (b.height * part).toInt()))
            val small = Bitmap.createScaledBitmap(if (b.config == Bitmap.Config.HARDWARE) b.copy(Bitmap.Config.ARGB_8888, false) else b, w, h, true)
            return Previews.text(w, h, IntArray(w * h).also { small.getPixels(it, 0, w, 0, 0, w, h) })
        }
        /** Kinds as the server takes them: `text/plain` without anything after it. */
        fun plainKind(kind: String?): String {
            val k = kind.orEmpty().substringBefore(';').trim().lowercase()
            return if (k.length <= 100 && Regex("^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$").matches(k)) k else "application/octet-stream"
        }
        fun plainName(name: String?): String {
            // Another app may give a path. Nobody who saves it later should have to deal with one.
            val clean = name.orEmpty().map { if (it.isISOControl()) ' ' else it }.joinToString("").trimEnd('/').substringAfterLast('/').trim().let { if (it.all { c -> c == '.' }) "File" else it }
            if (clean.length <= 200) return clean
            val end = Regex("\\.[^.]{1,10}$").find(clean)?.value.orEmpty()
            return clean.take(200 - end.length) + end
        }
    }
}
