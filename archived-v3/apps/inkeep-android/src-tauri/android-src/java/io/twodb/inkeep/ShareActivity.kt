package io.twodb.inkeep

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.MimeTypeMap
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream

/**
 * Android share target ("Share to Inkeep"): saves whatever another app shared — a link, plain text,
 * an image or a video — to the default board **in the background**. The app never opens: the share
 * sheet closes, a toast says where it went, and the user stays in the app they shared from.
 *
 * Flow: streams are copied into app-private storage (the granted `content://` URI dies with this
 * activity), then each item is handed to the Rust core (`RustBridge.saveShared`, or
 * `RustBridge.saveSharedMedia` for a multi-select, which becomes one pin with several assets), which
 * pins it through the gateway or parks it in the outbox when offline. If the core is not running yet it is
 * brought up headlessly (see [CoreBootstrap]); the core owns the file from then on.
 */
class ShareActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private val results = ArrayList<Pair<Boolean, String>>()
    private var expected = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NativeBridge.install(applicationContext)
        val items = ArrayList<Item>()
        when (intent?.action) {
            Intent.ACTION_SEND -> {
                // The contract is EXTRA_STREAM; some OEM galleries put the content: Uri in the intent data
                // instead, so accept that too (never an http(s) data Uri — that is a link, handled by the
                // text path via EXTRA_TEXT, and we must not fetch arbitrary URLs here).
                val stream =
                    intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
                        ?: intent?.data?.takeIf { it.scheme == "content" }
                val text = intent.getStringExtra(Intent.EXTRA_TEXT)
                val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
                if (stream != null) {
                    // The sending app already resolved the type; trust it before asking the resolver
                    // (which can answer null for some providers).
                    copyToStorage(stream, intent?.type)?.let { items += it }
                } else if (!text.isNullOrBlank()) {
                    items += Item.Text(listOfNotNull(subject?.takeIf { it.isNotBlank() }, text).joinToString("\n"))
                }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val declared = intent?.type
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.forEach { uri -> copyToStorage(uri, declared?.takeIf { !it.contains('*') })?.let { items += it } }
            }
        }
        if (items.isEmpty()) {
            finish()
            overridePendingTransition(0, 0)
            return
        }
        // Several media items from one share (Gallery multi-select) become ONE pin with a carousel;
        // anything else (text, a single image) is saved on its own.
        val media = items.filterIsInstance<Item.Media>()
        val singles = if (media.size > 1) items.filterNot { it is Item.Media } else items
        val batches = if (media.size > 1) listOf(media) else emptyList()
        expected = singles.size + batches.size
        CoreBootstrap.ensureCore(this) {
            for (item in singles) save(item)
            for (batch in batches) saveBatch(batch)
        }
        // Safety net: never leave the share sheet hanging if the core takes too long to come up.
        handler.postDelayed({ if (!isFinishing) finishWithSummary() }, MAX_WAIT_MS + 4_000)
    }

    private fun save(item: Item) {
        when (item) {
            is Item.Text -> RustBridge.saveShared("text", item.text, null, null, null, CaptureEncoding.nowLabel(), ::done)
            is Item.Media -> RustBridge.saveShared(item.kind, null, item.path, item.mimeType, item.title, null, ::done)
        }
    }

    /** One pin for the whole set; the title counts the assets ("3 photos", "2 photos · 1 file"). */
    private fun saveBatch(batch: List<Item.Media>) {
        val photos = batch.count { it.kind == "image" }
        val videos = batch.count { it.kind == "video" }
        val files = batch.count { it.kind == "file" }
        val parts = listOfNotNull(
            photos.takeIf { it > 0 }?.let { "$it photo" + if (it == 1) "" else "s" },
            videos.takeIf { it > 0 }?.let { "$it video" + if (it == 1) "" else "s" },
            files.takeIf { it > 0 }?.let { "$it file" + if (it == 1) "" else "s" },
        )
        val title = parts.joinToString(" · ")
        RustBridge.saveSharedMedia(batch.map { it.path }, batch.map { it.mimeType }, batch.map { it.title }, title, ::done)
    }

    private fun done(ok: Boolean, queued: Boolean, message: String) {
        results += (queued || ok) to message
        if (results.size >= expected) finishWithSummary()
    }

    private fun finishWithSummary() {
        if (isFinishing) return
        val message = when {
            results.isEmpty() -> "Inkeep is still starting — try again"
            results.size == 1 -> results[0].second
            results.all { it.first } -> "Saved ${results.size} items to Inkeep"
            else -> "${results.count { it.first }} of ${results.size} saved"
        }
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
        setResult(if (results.all { it.first }) RESULT_OK else RESULT_CANCELED)
        finish()
        overridePendingTransition(0, 0)
    }

    /**
     * A shared stream → a durable file. Any content type is accepted (the pin is private to the
     * workspace); `kind` tells the core what renders inline (`image`, `video`) and what becomes a
     * file tile (`file`). `title` is the sender's display name when there is one — that is what the
     * card shows under the file icon.
     */
    private fun copyToStorage(uri: Uri, declaredType: String? = null): Item? {
        val mime = (declaredType?.takeIf { it != "*" && it != "*/*" } ?: contentResolver.getType(uri) ?: guessMime(uri) ?: "application/octet-stream").lowercase()
        val dir = File(filesDir, "shared").apply { mkdirs() }
        val name = queryDisplayName(uri)
        val ext = name?.substringAfterLast('.', "")?.takeIf { it.isNotBlank() && it.length <= 8 }
            ?: MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            ?: if (mime.startsWith("video/")) "mp4" else "bin"
        val file = File(dir, "share-${System.currentTimeMillis()}-${(0..9999).random()}.$ext")
        return try {
            val input = contentResolver.openInputStream(uri)
            if (input == null) {
                android.util.Log.w("InkeepShare", "openInputStream returned null for $uri")
                return null
            }
            input.use { i -> FileOutputStream(file).use { output -> i.copyTo(output) } }
            val kind = when {
                mime.startsWith("image/") -> "image"
                mime.startsWith("video/") -> "video"
                else -> "file"
            }
            val title = when {
                kind == "image" && name == null -> "Image"
                kind == "video" && name == null -> "Video"
                name != null -> name
                else -> "File"
            }
            Item.Media(kind, file.absolutePath, mime, title)
        } catch (e: Exception) {
            android.util.Log.w("InkeepShare", "copy failed for $uri: $e")
            file.delete()
            null
        }
    }

    private fun queryDisplayName(uri: Uri): String? = runCatching {
        contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    }.getOrNull()

    /** Type from the URI's extension, or from the sender's display name (content URIs often lack one). */
    private fun guessMime(uri: Uri): String? {
        val fromUri = uri.lastPathSegment?.substringAfterLast('.', "")?.lowercase()?.takeIf { it.isNotBlank() }
        val ext = fromUri?.takeIf { MimeTypeMap.getSingleton().getMimeTypeFromExtension(it) != null }
            ?: queryDisplayName(uri)?.substringAfterLast('.', "")?.lowercase()?.takeIf { it.isNotBlank() }
        return ext?.let { MimeTypeMap.getSingleton().getMimeTypeFromExtension(it) }
    }

    companion object {
        private const val MAX_WAIT_MS = 10_000L
    }
}

/** One thing another app shared, after any stream was copied into app-private storage. */
private sealed interface Item {
    data class Text(val text: String) : Item
    /** `kind`: "image" | "video" (inline) or "file" (file tile); `title` is the sender's display name. */
    data class Media(val kind: String, val path: String, val mimeType: String, val title: String) : Item
}

/**
 * Brings the Rust core up without showing the app. The core lives inside MainActivity's Tauri
 * runtime, so when the process has no core yet (first launch after boot, after the OS reclaimed
 * it) we start MainActivity in **headless** mode: it initialises the runtime and immediately goes
 * away (see `MainActivity.EXTRA_HEADLESS`). The accessibility service normally keeps the process
 * alive, so this is the uncommon path.
 */
object CoreBootstrap {
    fun ensureCore(context: Context, onReady: () -> Unit) {
        if (RustBridge.available()) {
            onReady()
            return
        }
        context.startActivity(
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_NO_HISTORY)
                .putExtra(MainActivity.EXTRA_HEADLESS, true),
        )
        await(0, context, onReady)
    }

    private fun await(elapsed: Long, context: Context, onReady: () -> Unit) {
        if (RustBridge.available()) {
            onReady()
            return
        }
        if (elapsed >= 10_000L) {
            onReady() // let the caller fail with a clear message
            return
        }
        Handler(Looper.getMainLooper()).postDelayed({ await(elapsed + 150, context, onReady) }, 150)
    }
}

