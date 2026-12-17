package io.twodb.inkeep

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.MimeTypeMap
import java.io.File
import java.io.FileOutputStream

/**
 * Android share target. Receives `ACTION_SEND` (text or a single image) / `ACTION_SEND_MULTIPLE`
 * (images) from any app, copies image streams into app cache (the granted `content://` URI is only
 * valid during this activity), then hands the payload to the main activity, which routes it to the
 * WebView's `ShareReceiver` through a Tauri event. Finishes immediately so the share sheet closes.
 *
 * Text that is a URL is saved straight to the default board without any UI (`POST /share`), matching
 * the extension's "quick save"; anything else opens the save dialog.
 */
class ShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NativeBridge.install(applicationContext)
        val payloads = ArrayList<PendingSharePayload>()
        when (intent?.action) {
            Intent.ACTION_SEND -> {
                val stream = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
                val text = intent.getStringExtra(Intent.EXTRA_TEXT)
                val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
                if (stream != null) {
                    copyToCache(stream)?.let { payloads += PendingSharePayload(kind = "image", path = it.first, mimeType = it.second, text = text) }
                } else if (!text.isNullOrBlank()) {
                    payloads += PendingSharePayload(kind = "text", text = listOfNotNull(subject, text).joinToString("\n"))
                }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.forEach { uri ->
                    copyToCache(uri)?.let { payloads += PendingSharePayload(kind = "image", path = it.first, mimeType = it.second) }
                }
            }
        }
        if (payloads.isEmpty()) {
            finish()
            return
        }
        val bundles = ArrayList<Bundle>(payloads.map { it.toBundle() })
        val target = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putParcelableArrayListExtra(MainActivity.EXTRA_SHARE_PAYLOADS, bundles)
        startActivity(target)
        finish()
        overridePendingTransition(0, 0)
    }

    private fun copyToCache(uri: Uri): Pair<String, String>? {
        return try {
            val mime = contentResolver.getType(uri) ?: guessMime(uri) ?: "image/png"
            val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"
            val file = File(cacheDir, "share-${System.currentTimeMillis()}-${(0..9999).random()}.$ext")
            contentResolver.openInputStream(uri)?.use { input -> FileOutputStream(file).use { output -> input.copyTo(output) } } ?: return null
            file.absolutePath to mime
        } catch (_: Exception) {
            null
        }
    }

    private fun guessMime(uri: Uri): String? = MimeTypeMap.getSingleton().getMimeTypeFromExtension(uri.lastPathSegment?.substringAfterLast('.', "")?.lowercase() ?: "")
}

/** Serialized as a Bundle to the main activity (see [MainActivity.EXTRA_SHARE_PAYLOADS]). */
data class PendingSharePayload(val kind: String, val path: String? = null, val mimeType: String? = null, val text: String? = null) {
    fun toBundle(): Bundle = Bundle().apply {
        putString("kind", kind)
        path?.let { putString("path", it) }
        mimeType?.let { putString("mimeType", it) }
        text?.let { putString("text", it) }
    }
}

