package io.twodb.inkeep

import android.graphics.Bitmap
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Shared helpers for the capture flow: frame encoding and the pin title's local timestamp. */
object CaptureEncoding {
    /** What the encoded frame is; Rust tells the server the same when uploading. */
    const val CONTENT_TYPE = "image/png"

    /**
     * Writes `bitmap` as a **lossless** PNG into `dir`. Screenshots may be OCR'd later, so no lossy
     * compression here; the upload goes straight to object storage via a presigned PUT, so size is
     * not a gateway concern.
     */
    fun writeFrame(dir: File, bitmap: Bitmap): File {
        val file = File(dir, "capture-${System.currentTimeMillis()}.png")
        FileOutputStream(file).use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out) }
        return file
    }

    /** "Screenshot 2026-12-18 08:13" in the device's time zone (the server stores its own UTC `createdAt`). */
    fun title(now: Long = System.currentTimeMillis()): String = "Screenshot " + nowLabel(now)

    /** "2026-12-18 08:13" in the device's time zone. */
    fun nowLabel(now: Long = System.currentTimeMillis()): String =
        SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()).format(Date(now))
}
