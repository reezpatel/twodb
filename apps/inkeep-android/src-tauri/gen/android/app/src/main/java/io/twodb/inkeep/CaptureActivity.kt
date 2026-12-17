package io.twodb.inkeep

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max

/**
 * Headless entry point for SnapKeyMap: launched by the launcher shortcut ("Pin screenshot") or by
 * the `inkeep://capture` deep link. Takes a screenshot of whatever is on screen, uploads it to the
 * default Inkeep board through the Rust core, shows a toast and finishes — the previous app stays
 * in the foreground.
 *
 * Screenshot strategy:
 *  1. Accessibility service enabled → `GLOBAL_ACTION_TAKE_SCREENSHOT` (system writes the file; no
 *     prompt, no preview on most OEMs).
 *  2. Otherwise → MediaProjection (one consent dialog per capture, Android 14+).
 * The produced image is then located in MediaStore (newest row under Pictures/Screenshots since the
 * capture started) and copied into app cache so Rust can read it with plugin-fs.
 */
class CaptureActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private var captureStartedAt = 0L
    private var boardId: String? = null
    private var projection: android.media.projection.MediaProjection? = null
    private var imageReader: android.media.ImageReader? = null
    private var virtualDisplay: android.hardware.display.VirtualDisplay? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        boardId = intent?.getStringExtra(EXTRA_BOARD_ID)
        if (intent?.action == Intent.ACTION_VIEW) {
            // inkeep://capture?boardId=… — SnapKeyMap "Open a link" path.
            boardId = intent.data?.getQueryParameter("boardId") ?: boardId
        }
        NativeBridge.install(applicationContext)
        captureStartedAt = System.currentTimeMillis()

        when {
            InkeepAccessibilityService.takeScreenshot() -> waitForSystemScreenshot()
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> startProjection()
            else -> finishWithError("Screenshots need Android 10 or newer")
        }
    }

    // ---- strategy 1: system screenshot via accessibility -------------------------------------------------

    private fun waitForSystemScreenshot() {
        // SystemUI writes the file asynchronously; poll MediaStore for a row newer than the capture.
        val needsPermission = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) != PackageManager.PERMISSION_GRANTED
        if (needsPermission) {
            requestPermissions(arrayOf(Manifest.permission.READ_MEDIA_IMAGES), REQ_READ_MEDIA)
            return
        }
        pollForScreenshot(attempt = 0)
    }

    private fun pollForScreenshot(attempt: Int) {
        val uri = newestScreenshotUri()
        if (uri != null) {
            copyAndUpload(uri)
            return
        }
        if (attempt >= POLL_ATTEMPTS) {
            finishWithError("Screenshot not found")
            return
        }
        handler.postDelayed({ pollForScreenshot(attempt + 1) }, POLL_INTERVAL_MS)
    }

    private fun newestScreenshotUri(): Uri? {
        val projection = arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_ADDED)
        // The system screenshot may still be IS_PENDING briefly; accept pending rows too.
        val selection = "${MediaStore.Images.Media.DATE_ADDED} >= ? AND ${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?"
        val args = arrayOf((captureStartedAt / 1000).toString(), "Pictures/Screenshots%")
        return try {
            contentResolver.query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, projection, selection, args, "${MediaStore.Images.Media.DATE_ADDED} DESC")?.use { c ->
                if (c.moveToFirst()) Uri.withAppendedPath(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c.getLong(0).toString()) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_READ_MEDIA) {
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) pollForScreenshot(0) else startProjection()
        } else if (requestCode == REQ_PROJECTION_RESULT) {
            finishWithError("Cancelled")
        }
    }

    // ---- strategy 2: MediaProjection fallback -------------------------------------------------------------

    private fun startProjection() {
        val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        startActivityForResult(manager.createScreenCaptureIntent(), REQ_PROJECTION)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_PROJECTION) return
        if (resultCode != RESULT_OK || data == null) {
            finishWithError("Screenshot cancelled")
            return
        }
        runProjection(resultCode, data)
    }

    private fun runProjection(resultCode: Int, data: Intent) {
        val metrics = resources.displayMetrics
        val width = max(1, metrics.widthPixels)
        val height = max(1, metrics.heightPixels)
        val density = metrics.densityDpi
        val reader = android.media.ImageReader.newInstance(width, height, android.graphics.PixelFormat.RGBA_8888, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ r ->
            val image = r.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                val file = File(cacheDir, "capture-${System.currentTimeMillis()}.png")
                FileOutputStream(file).use { out ->
                    val bitmap = android.graphics.Bitmap.createBitmap(image.width, image.height, android.graphics.Bitmap.Config.ARGB_8888)
                    bitmap.copyPixelsFromBuffer(image.planes[0].buffer)
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
                    bitmap.recycle()
                }
                upload(file.absolutePath)
            } catch (e: Exception) {
                finishWithError(e.message ?: "Screenshot failed")
            } finally {
                image.close()
            }
            stopProjection()
        }, handler)
        val mp = (getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager).getMediaProjection(resultCode, data) ?: return finishWithError("Could not start screen capture")
        projection = mp
        virtualDisplay = mp.createVirtualDisplay("inkeep-capture", width, height, density, android.hardware.display.DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.surface, null, handler)
    }

    private fun stopProjection() {
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
        projection?.stop()
        projection = null
    }

    // ---- upload -----------------------------------------------------------------------------------------

    private fun copyAndUpload(uri: Uri) {
        try {
            val file = File(cacheDir, "capture-${System.currentTimeMillis()}.png")
            contentResolver.openInputStream(uri)?.use { input -> FileOutputStream(file).use { output -> input.copyTo(output) } } ?: return finishWithError("Could not read the screenshot")
            upload(file.absolutePath)
        } catch (e: Exception) {
            finishWithError(e.message ?: "Could not read the screenshot")
        }
    }

    /** Hands the file to the Rust core; the result toast is shown from Kotlin so the user gets feedback. */
    private fun upload(path: String) {
        CaptureUpload.start(this, path, boardId) { ok, message -> finishWithMessage(if (ok) message else message, ok) }
    }

    private fun finishWithMessage(message: String, ok: Boolean) {
        Toast.makeText(this, message, if (ok) Toast.LENGTH_SHORT else Toast.LENGTH_LONG).show()
        setResult(if (ok) RESULT_OK else RESULT_CANCELED)
        finish()
        overridePendingTransition(0, 0)
    }

    private fun finishWithError(message: String) = finishWithMessage(message, ok = false)

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        stopProjection()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_BOARD_ID = "io.twodb.inkeep.extra.BOARD_ID"
        private const val REQ_READ_MEDIA = 7101
        private const val REQ_PROJECTION = 7102
        private const val REQ_PROJECTION_RESULT = 7103
        private const val POLL_INTERVAL_MS = 250L
        private const val POLL_ATTEMPTS = 20 // 5 s

        /** Builds the intent SnapKeyMap's `OpenShortcut` stores (so the shortcut and the deep link agree). */
        fun intent(context: Context, boardId: String? = null): Intent =
            Intent(context, CaptureActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
                .apply { boardId?.let { putExtra(EXTRA_BOARD_ID, it) } }
    }
}

