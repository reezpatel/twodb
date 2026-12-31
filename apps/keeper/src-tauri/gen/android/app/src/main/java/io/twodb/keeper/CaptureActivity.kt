package io.twodb.keeper

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.widget.Toast
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream

/** Android's own consent dialog, then exactly one MediaProjection frame. No Accessibility. */
class CaptureActivity : Activity() {
  private var asked = false
  private var completed = false
  private val resultReceiver = object : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action != NativeIntake.ACTION_CAPTURE_RESULT) return
      if (intent.getStringExtra(NativeIntake.EXTRA_ID) != captureId) return
      completed = true
      val ok = intent.getBooleanExtra("ok", false)
      if (!ok) Toast.makeText(this@CaptureActivity, intent.getStringExtra("message") ?: "Screenshot failed.", Toast.LENGTH_LONG).show()
      setResult(if (ok) RESULT_OK else RESULT_CANCELED)
      finish()
    }
  }
  private var captureId: String = ""
  private var cancelled = false
  companion object {
    private const val REQUEST = 4041
  }
  private val cancelReceiver = object : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == CaptureService.ACTION_CAPTURE && intent.getStringExtra(NativeIntake.EXTRA_ID) == captureId) cancelled = true
    }
  }
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    captureId = savedInstanceState?.getString("captureId") ?: NativeIntake.screenshotId()
    ContextCompat.registerReceiver(this, resultReceiver, IntentFilter(NativeIntake.ACTION_CAPTURE_RESULT), ContextCompat.RECEIVER_NOT_EXPORTED)
    ContextCompat.registerReceiver(this, cancelReceiver, IntentFilter(CaptureService.ACTION_CAPTURE), ContextCompat.RECEIVER_NOT_EXPORTED)
    if (intent?.action == Intent.ACTION_VIEW && intent.data?.scheme != "keeper") {
      fail("This is not a Keeper screenshot request.")
      return
    }
    if (savedInstanceState?.getBoolean("asked") == true) return
    NativeBootstrap.start(this) {
      if (NativeIntake.isReady()) ask()
      else fail("Keeper is still opening. Please try again.")
    }
  }
  private fun ask() {
    asked = true
    try {
      val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      startActivityForResult(manager.createScreenCaptureIntent(), REQUEST)
    } catch (e: Exception) { fail(e.message ?: "Android could not request screen capture.") }
  }
  @Deprecated("Deprecated in Java")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode != REQUEST) return
    if (resultCode != RESULT_OK || data == null) { fail("Screenshot permission was not granted."); return }
    // Moving a task to the background after consent would make Android 14+ reject the
    // required mediaProjection service. Finish only after its result confirms one frame.
    CaptureService.start(this, resultCode, data, captureId)
  }
  override fun onSaveInstanceState(outState: Bundle) {
    outState.putBoolean("asked", asked)
    outState.putString("captureId", captureId)
    super.onSaveInstanceState(outState)
  }
  override fun onDestroy() {
    try { unregisterReceiver(resultReceiver) } catch (_: IllegalArgumentException) {}
    try { unregisterReceiver(cancelReceiver) } catch (_: IllegalArgumentException) {}
    if (isFinishing && !completed && !cancelled) {
      sendBroadcast(Intent(CaptureService.ACTION_CAPTURE).setPackage(packageName).putExtra(NativeIntake.EXTRA_ID, captureId))
    }
    super.onDestroy()
  }
  private fun fail(message: String) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); setResult(RESULT_CANCELED); finish() }
}

/** The foreground lifetime required by Android 14+. It is always stopped after one frame. */
class CaptureService : android.app.Service() {
  private var projection: MediaProjection? = null
  private var reader: ImageReader? = null
  private var display: android.hardware.display.VirtualDisplay? = null
  private var worker: HandlerThread? = null
  private val done = java.util.concurrent.atomic.AtomicBoolean(false)
  private var timeout: Runnable? = null
  private var captureId = ""
  private val main = Handler(Looper.getMainLooper())
  private val cancelReceiver = object : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == ACTION_CAPTURE && intent.getStringExtra(NativeIntake.EXTRA_ID) == captureId) main.post { finishError("Screenshot cancelled.") }
    }
  }

  override fun onBind(intent: Intent?) = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (done.get()) return START_NOT_STICKY
    if (intent?.action != ACTION_CAPTURE) { stopSelf(); return START_NOT_STICKY }
    captureId = intent.getStringExtra(NativeIntake.EXTRA_ID) ?: NativeIntake.screenshotId()
    ContextCompat.registerReceiver(this, cancelReceiver, IntentFilter(ACTION_CAPTURE), ContextCompat.RECEIVER_NOT_EXPORTED)
    try {
      NotificationManagerCompat.from(this).createNotificationChannel(
        NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW).setName("Screenshot capture").setDescription("One screenshot, only after Android's consent").build()
      )
      val notification = NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_menu_camera)
        .setContentTitle("Keeper is capturing one screenshot")
        .setContentText("Stops automatically after one frame.")
        .setOngoing(true).setCategory(NotificationCompat.CATEGORY_SERVICE).build()
      val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0
      ServiceCompat.startForeground(this, ID, notification, type)
      val result = intent.getIntExtra(EXTRA_RESULT, 0)
      val data: Intent = intent.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        ?: throw IllegalArgumentException("Android did not grant screen capture.")
      val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val projection = manager.getMediaProjection(result, data) ?: throw IllegalArgumentException("Android did not start screen capture.")
      this.projection = projection
      val callback = object : MediaProjection.Callback() { override fun onStop() { finishError("Android stopped screen capture.") } }
      projection.registerCallback(callback, Handler(Looper.getMainLooper()))
      val metrics = resources.displayMetrics
      val reader = ImageReader.newInstance(metrics.widthPixels, metrics.heightPixels, PixelFormat.RGBA_8888, 2)
      this.reader = reader
      val worker = HandlerThread("keeper-one-frame").also { it.start() }
      this.worker = worker
      reader.setOnImageAvailableListener({ source ->
        // Image is valid only until this callback returns. Encode synchronously here;
        // posting frame(image) to another thread would read an already-closed Image.
        val image = source.acquireLatestImage() ?: return@setOnImageAvailableListener
        try { frame(image) } catch (e: Exception) { finishError(e.message ?: "The screenshot could not be read.") }
        finally { image.close() }
      }, Handler(worker.looper))
      display = projection.createVirtualDisplay(
        "keeper-screenshot", metrics.widthPixels, metrics.heightPixels, metrics.densityDpi,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.surface, null, Handler(worker.looper)
      )
      timeout = Runnable { finishError("No screenshot arrived. Protected content may not allow capture.") }
      Handler(Looper.getMainLooper()).postDelayed(timeout!!, 15_000)
    } catch (e: Exception) { finishError(e.message ?: "Android refused screenshot capture.") }
    return START_NOT_STICKY
  }

  private fun frame(image: Image) {
    if (done.get()) return
    if (image.planes.isEmpty()) throw IllegalArgumentException("Android returned no screenshot pixels.")
    val plane = image.planes[0]
    val width = image.width
    val height = image.height
    val stride = plane.rowStride - plane.pixelStride * width
    val full = Bitmap.createBitmap(width + stride / plane.pixelStride, height, Bitmap.Config.ARGB_8888)
    full.copyPixelsFromBuffer(plane.buffer)
    val frame = Bitmap.createBitmap(full, 0, 0, width, height)
    if (frame.width < 1 || frame.height < 1) throw IllegalArgumentException("The screenshot was empty.")
    val directory = File(cacheDir, "incoming").apply { mkdirs() }
    val id = captureId
    val file = File(directory, "$id.png")
    FileOutputStream(file).use { output ->
      check(frame.compress(Bitmap.CompressFormat.PNG, 100, output)) { "The screenshot could not be encoded." }
      output.fd.sync()
    }
    full.recycle()
    if (frame !== full) frame.recycle()
    if (file.length() !in 1..NativeIntake.MAX_FILE) throw IllegalArgumentException("The screenshot exceeds Keeper's 25 MiB attachment limit.")
    if (!done.compareAndSet(false, true)) { file.delete(); return }
    main.post {
      // A normal projection.stop must not be reported as a second failure result.
      stop()
      NativeIntake.begin(this, Incoming.Request(id, NativeIntake.screenshotTitle(), "", "Screenshot captured with Android's consent.", null,
        listOf(Incoming.FilePart(file.name, "image/png", file))))
      stopSelf()
      startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
      sendBroadcast(Intent(NativeIntake.ACTION_CAPTURE_RESULT).setPackage(packageName)
        .putExtra(NativeIntake.EXTRA_ID, id).putExtra("ok", true))
    }
  }

  private fun finishError(message: String) {
    if (!done.compareAndSet(false, true)) return
    main.post {
      stop()
      Toast.makeText(this, message, Toast.LENGTH_LONG).show()
      stopSelf()
      sendBroadcast(Intent(NativeIntake.ACTION_CAPTURE_RESULT).setPackage(packageName)
        .putExtra(NativeIntake.EXTRA_ID, captureId).putExtra("ok", false).putExtra("message", message))
    }
  }
  private fun stop() {
    timeout?.let { Handler(Looper.getMainLooper()).removeCallbacks(it) }
    timeout = null
    display?.release(); display = null
    reader?.close(); reader = null
    projection?.stop(); projection = null
    worker?.quitSafely(); worker = null
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
  }
  override fun onDestroy() {
    main.post { stop() }
    try { unregisterReceiver(cancelReceiver) } catch (_: IllegalArgumentException) {}
    super.onDestroy()
  }
  override fun onTimeout(startId: Int, fgsType: Int) { finishError("Android stopped the screenshot service.") }

  companion object {
    const val ACTION_CAPTURE = "io.twodb.keeper.CAPTURE_FRAME"
    const val EXTRA_RESULT = "io.twodb.keeper.CAPTURE_RESULT"
    const val EXTRA_DATA = "io.twodb.keeper.CAPTURE_DATA"
    const val CHANNEL = "keeper-capture"
    const val ID = 102
    fun start(activity: Activity, result: Int, data: Intent, id: String) {
      val intent = Intent(activity, CaptureService::class.java).setAction(ACTION_CAPTURE)
        .putExtra(EXTRA_RESULT, result).putExtra(EXTRA_DATA, data).putExtra(NativeIntake.EXTRA_ID, id)
      ContextCompat.startForegroundService(activity, intent)
    }
  }
}
