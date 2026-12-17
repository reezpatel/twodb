package io.twodb.inkeep

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max

/**
 * Entry point for SnapKeyMap: launched by the launcher shortcut ("Pin screenshot") or by the
 * `inkeep://capture` deep link. Captures what is on screen **silently** and pins it to the default
 * Inkeep board through the Rust core, while a Mind Space-style overlay lifts the frame off the
 * screen and docks it into an edge pill (see [CaptureOverlayView]). The user's app stays underneath
 * the whole time.
 *
 * Screenshot strategy:
 *  1. Accessibility service enabled → `AccessibilityService.takeScreenshot` (pixels handed to us
 *     directly: no flash, no shutter, nothing in the gallery). This is the intended path.
 *  2. Android 11–13 without the service → MediaProjection single frame (one consent dialog).
 *     On Android 14+ MediaProjection additionally needs a mediaProjection foreground service and
 *     shows a persistent "casting" notification, which is the wrong feel for a Snap Key press —
 *     so there we ask the user to enable the service instead.
 */
class CaptureActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private var boardId: String? = null
    private var projection: android.media.projection.MediaProjection? = null
    private var imageReader: android.media.ImageReader? = null
    private var virtualDisplay: android.hardware.display.VirtualDisplay? = null
    private var overlay: CaptureOverlayView? = null
    private var finished = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        boardId = intent?.getStringExtra(EXTRA_BOARD_ID)
        if (intent?.action == Intent.ACTION_VIEW) {
            // inkeep://capture?boardId=… — SnapKeyMap "Open a link" path.
            boardId = intent.data?.getQueryParameter("boardId") ?: boardId
        }
        NativeBridge.install(applicationContext)
        overlay = CaptureOverlayView(this)
        setContentView(overlay)

        if (InkeepAccessibilityService.available()) {
            captureSilently()
        } else if (InkeepAccessibilityService.enabledInSettings(this)) {
            // Bound in Settings but not yet rebound to this process (e.g. right after an install or
            // a force-stop): give the system a moment before giving up on the silent path.
            waitForService()
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startProjection()
        } else {
            finishWithError("Turn on Inkeep screenshot access in Settings → Accessibility")
        }
    }

    private fun waitForService() {
        if (InkeepAccessibilityService.available()) return captureSilently()
        if (serviceWaitMs >= SERVICE_WAIT_MAX_MS) return finishWithError("Screenshot access is still starting — try again")
        handler.postDelayed({ serviceWaitMs += 150; waitForService() }, 150)
    }

    private var serviceWaitMs = 0L

    // ---- strategy 1: silent capture through the accessibility service ---------------------------------

    private fun captureSilently() {
        InkeepAccessibilityService.captureScreen(this) { file, error ->
            if (file == null) {
                // Silent path failed (secure window, system throttle, or the service dropped): on
                // Android 11–13 the projection consent is an acceptable fallback; on 14+ it would
                // need a foreground service and a "casting" notice, so report the reason instead.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) startProjection() else finishWithError(error ?: "Screenshot failed")
                return@captureScreen
            }
            onCaptured(file)
        }
    }

    // ---- strategy 2: MediaProjection (no accessibility service) ------------------------------------------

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
                    val bitmap = Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888)
                    bitmap.copyPixelsFromBuffer(image.planes[0].buffer)
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
                    bitmap.recycle()
                }
                stopProjection()
                onCaptured(file)
            } catch (e: Exception) {
                stopProjection()
                finishWithError(e.message ?: "Screenshot failed")
            } finally {
                image.close()
            }
        }, handler)
        val mp = (getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager).getMediaProjection(resultCode, data) ?: return finishWithError("Could not start screen capture")
        projection = mp
        virtualDisplay = try {
            mp.createVirtualDisplay("inkeep-capture", width, height, density, android.hardware.display.DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.surface, null, handler)
        } catch (e: Exception) {
            // Android 14+ refuses a projection without a mediaProjection foreground service.
            stopProjection()
            finishWithError("Turn on Inkeep screenshot access in Settings → Accessibility")
            return
        }
    }

    private fun stopProjection() {
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
        projection?.stop()
        projection = null
    }

    // ---- overlay + upload ----------------------------------------------------------------------------

    /** Frame on disk: play the lift-off with the frame, upload underneath, dock on completion. */
    private fun onCaptured(file: File) {
        val bitmap = decodeForOverlay(file) ?: return finishWithError("Could not read the screenshot")
        overlay?.start(bitmap)
        // Lift + hover take ~900ms; dock at the latest shortly after so the pill can report.
        val minDock = Runnable { dockWhenReady() }
        handler.postDelayed(minDock, MIN_DOCK_DELAY_MS)
        CaptureUpload.start(this, file.absolutePath, boardId) { ok, message -> uploadDone(ok, message) }
    }

    private var uploadResult: Pair<Boolean, String>? = null
    private var docked = false

    private fun dockWhenReady() {
        if (finished || docked) return
        docked = true
        overlay?.dock {
            uploadResult?.let { (ok, message) -> showResult(ok, message) }
        }
    }

    private fun uploadDone(ok: Boolean, message: String) {
        uploadResult = ok to message
        if (docked) showResult(ok, message)
    }

    private fun showResult(ok: Boolean, message: String) {
        if (finished) return
        overlay?.result(ok, message) { finishWithMessage(message, ok, toast = false) }
    }

    /** Downscaled copy for the overlay: the full-res PNG is for the pin; animating a 1440×3168 bitmap is wasteful. */
    private fun decodeForOverlay(file: File): Bitmap? {
        val target = resources.displayMetrics.widthPixels
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= target) sample *= 2
            BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
        } catch (_: Exception) {
            null
        }
    }

    private fun finishWithMessage(message: String, ok: Boolean, toast: Boolean = true) {
        if (finished) return
        finished = true
        if (toast) android.widget.Toast.makeText(this, message, if (ok) android.widget.Toast.LENGTH_SHORT else android.widget.Toast.LENGTH_LONG).show()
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
        private const val REQ_PROJECTION = 7102
        /** The card hovers for at least this long before docking, whatever the upload does. */
        private const val MIN_DOCK_DELAY_MS = 900L
        /** How long to wait for the accessibility service to rebind after an install / force-stop. */
        private const val SERVICE_WAIT_MAX_MS = 1_500L

        /** Builds the intent SnapKeyMap's `OpenShortcut` stores (so the shortcut and the deep link agree). */
        fun intent(context: Context, boardId: String? = null): Intent =
            Intent(context, CaptureActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
                .apply { boardId?.let { putExtra(EXTRA_BOARD_ID, it) } }
    }
}

