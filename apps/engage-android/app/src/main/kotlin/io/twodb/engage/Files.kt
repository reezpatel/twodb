package io.twodb.engage

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import io.twodb.kit.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.io.OutputStream

/** What the files of a mail can have together. */
const val LARGEST = 25_000_000L

class NoFile(val reason: String) : Exception(reason)
/** Where a file is: the table, the key of the row, and the id of the file. */
data class FileAt(val table: String, val key: List<String>, val file: String)
fun Attachment.at(file: String) = FileAt("engage__attachment", listOf(message_id, id), file)
val SmsFile.at get() = FileAt("engage__sms_file", listOf(sms_id, id), file)
val ContactRow.at get() = photo?.let { FileAt("engage__contact", listOf(id), it) }

/** What this app shows itself. SVG is none, as it is a small program. */
fun isPicture(kind: String) = Regex("^image/(png|jpe?g|gif|webp)$", RegexOption.IGNORE_CASE).matches(kind)
fun plainKind(kind: String?) = kind?.substringBefore(';')?.trim()?.lowercase()?.takeIf { Regex("[a-z0-9.+-]+/[a-z0-9.+*-]+").matches(it) } ?: "application/octet-stream"
/** Names come from other apps and other people. They must be no path, and look like what they are. */
fun plainName(name: String?): String = name.orEmpty().filter { !it.isISOControl() && Character.getType(it) != Character.FORMAT.toInt() }.substringAfterLast('/').substringAfterLast('\\').trim().trimStart('.').let { if (it.length > 150) it.take(110) + it.takeLast(40) else it }.ifEmpty { "File" }
fun sizeOf(bytes: Long): String = when { bytes < 1000 -> "$bytes B"; bytes < 1_000_000 -> "${bytes / 1000} kB"; else -> "%.1f MB".format(bytes / 1_000_000.0) }

class Files(private val context: Context) {
    data class Copied(val path: String, val name: String, val kind: String, val size: Long)
    private val sending = File(context.cacheDir, "sending").apply { mkdirs() }
    private val opened = File(context.cacheDir, "opened").apply { mkdirs() }
    /** For what another app writes or reads for this one, such as an MMS. */
    val exchange = File(context.cacheDir, "mms").apply { mkdirs() }

    /** What an earlier run of the app has left. What waits to be sent is encrypted elsewhere. */
    fun clean() {
        sending.listFiles()?.forEach { it.delete() }
        // Another app may still show one of these.
        val old = System.currentTimeMillis() - 24 * HOUR
        for (f in listOf(opened, exchange)) f.walkBottomUp().filter { it != f && it.lastModified() < old }.forEach { it.delete() }
    }
    fun uriOf(f: File): Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", f)

    private fun look(uri: Uri): Pair<String, Long> = try {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c -> if (c.moveToFirst()) plainName(c.getString(0)) to (if (c.isNull(1)) 0 else c.getLong(1)) else null }
    // The app that offers it can fail in any way, and that arrives here.
    } catch (e: RuntimeException) { Log.i(LOG, "name: $e"); null } ?: ("File" to 0)
    fun nameOf(uri: Uri): String = look(uri).first

    /** Copied into the cache of the app, as another app may take its file away. */
    suspend fun take(uri: Uri, most: Long = LARGEST): Copied = withContext(Dispatchers.IO) {
        try {
            // Only what another app offers. A path of our own files could come from anywhere.
            if (uri.scheme != "content") throw NoFile(UNREADABLE)
            val (name, size) = look(uri)
            val large = "A file can have up to ${sizeOf(most)}."
            if (size > most) throw NoFile(large)
            val kind = plainKind(context.contentResolver.getType(uri) ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()))
            val file = File(sending, Ids.new())
            var all = 0L
            try {
                (context.contentResolver.openInputStream(uri) ?: throw IOException("nothing there")).use { from ->
                    file.outputStream().use { out ->
                        val some = ByteArray(1 shl 16)
                        while (true) {
                            val n = from.read(some)
                            if (n < 0) break
                            all += n
                            // Not every app says how large its file is.
                            if (all > most) throw NoFile(large)
                            out.write(some, 0, n)
                        }
                    }
                }
                if (all == 0L) throw NoFile("The file is empty.")
            } catch (e: Exception) { file.delete(); throw e }
            Copied(file.path, name, kind, all)
        } catch (e: IOException) { Log.i(LOG, "file: $e"); throw NoFile(UNREADABLE) } catch (e: CancellationException) { throw e } catch (e: RuntimeException) { Log.i(LOG, "file: $e"); throw NoFile(UNREADABLE) }
    }
    private suspend fun write(w: WorkspaceBridge, at: FileAt, to: () -> OutputStream) = withContext(Dispatchers.IO) {
        w.openFile(at.table, at.key, at.file, "original").use { f ->
            to().use { out -> var from = 0L; while (true) { val some = f.read(from, 1 shl 18); if (some.isEmpty()) break; out.write(some); from += some.size } }
        }
    }
    /** Writes it to a place that the user has chosen. */
    suspend fun save(w: WorkspaceBridge, at: FileAt, to: Uri) {
        try { write(w, at) { context.contentResolver.openOutputStream(to, "wt") ?: throw IOException("nowhere") } } catch (e: IOException) { Log.i(LOG, "save: $e"); throw BridgeException("file.unwritable", "The file could not be saved there.") }
    }
    /** Shows it in another app, which gets a copy that is deleted after a day. */
    suspend fun open(w: WorkspaceBridge, at: FileAt, name: String, kind: String) {
        val f = File(File(opened, Ids.new()).apply { mkdirs() }, plainName(name))
        try { write(w, at) { f.outputStream() } } catch (e: IOException) { Log.i(LOG, "open: $e"); throw BridgeException("file.unwritable", "This phone has no room for the file.") }
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uriOf(f), plainKind(kind)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(i) } catch (e: ActivityNotFoundException) { Log.i(LOG, "$e"); f.delete(); throw BridgeException("file.no_app", "This phone has no app for this file. Save it instead.") }
    }
    companion object { const val UNREADABLE = "This file cannot be read." }
}
