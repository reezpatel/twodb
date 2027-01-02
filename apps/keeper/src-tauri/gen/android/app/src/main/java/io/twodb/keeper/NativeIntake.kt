package io.twodb.keeper

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import android.widget.Toast
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Private Tauri plugin: called by Rust, never registered as a WebView command. */
@InvokeArg
class WorkspaceArgs { var id: String = "" }
@InvokeArg
class PartArgs { var stableId: String = ""; var index: Int = 0 }

object Incoming {
  data class FilePart(val name: String, val kind: String, val file: File) {
    fun bytes(): ByteArray = FileInputStream(file).use { input ->
      check(file.length() in 1..NativeIntake.MAX_FILE) { "Each shared file must contain 1 byte to 25 MiB." }
      val bytes = ByteArray(file.length().toInt())
      var offset = 0
      while (offset < bytes.size) {
        val read = input.read(bytes, offset, bytes.size - offset)
        check(read >= 0) { "The shared file is incomplete." }
        offset += read
      }
      bytes
    }
  }
  data class Request(val stableId: String, val title: String, val url: String, val note: String, val board: String?, val files: List<FilePart>)
  private val all = ConcurrentHashMap<String, Request>()
  fun put(request: Request) {
    val old = all.putIfAbsent(request.stableId, request)
    check(old == null || old == request) { "A share id is already being used for different content." }
  }
  fun get(id: String): Request? = all[id]
  fun discard(id: String) { all.remove(id)?.files?.forEach { it.file.delete() } }
  fun textUrl(text: String): String {
    val value = text.trim()
    return if (value.startsWith("http://") || value.startsWith("https://")) value.substringBefore('\n').substringBefore(' ').take(8192) else ""
  }
  fun title(text: String, fallback: String): String {
    val url = textUrl(text)
    val subject = if (url.isEmpty()) text.lineSequence().firstOrNull()?.trim().orEmpty() else url.substringAfter("://").substringBefore('/')
    return subject.ifBlank { fallback }.take(1024)
  }
  fun fromShare(activity: Activity, intent: Intent): Request {
    val stableId = UUID.randomUUID().toString()
    val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
    val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
    val parts = mutableListOf<FilePart>()
    try {
      fun copy(uri: Uri, declared: String?) {
        check(parts.size < NativeIntake.MAX_FILES) { "A share may contain at most 20 files." }
        val mime = (declared?.takeUnless { it == "*/*" } ?: activity.contentResolver.getType(uri)
          ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(uri.lastPathSegment?.substringAfterLast('.', ""))
          ?: "application/octet-stream").lowercase()
        val name = displayName(activity, uri) ?: "shared-${UUID.randomUUID()}.${MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"}"
        val dir = File(activity.cacheDir, "incoming").apply { mkdirs() }
        val file = File(dir, "$stableId-${parts.size}")
        activity.contentResolver.openInputStream(uri)?.use { input ->
          FileOutputStream(file).use { output ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
              val count = input.read(buffer)
              if (count < 0) break
              total += count
              check(total <= NativeIntake.MAX_FILE) { "Each shared file must contain 1 byte to 25 MiB." }
              output.write(buffer, 0, count)
            }
            output.fd.sync()
          }
        } ?: throw IllegalArgumentException("The sending app did not allow Keeper to read this file.")
        check(file.length() > 0) { "An empty file cannot be saved." }
        parts += FilePart(name, mime, file)
      }
      when (intent.action) {
        Intent.ACTION_SEND -> {
          val stream = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            ?: intent.data?.takeIf { it.scheme == "content" }
          if (stream != null) copy(stream, intent.type)
        }
        Intent.ACTION_SEND_MULTIPLE -> {
          val streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
          check(streams.size <= NativeIntake.MAX_FILES) { "A share may contain at most 20 files." }
          streams.forEach { copy(it, intent.type) }
        }
      }
      if (parts.isEmpty() && text.isBlank() && subject.isBlank()) throw IllegalArgumentException("There is nothing to save.")
      val url = textUrl(text)
      val note = listOf(subject, text).filter { it.isNotBlank() && it != url }.joinToString("\n").take(20_000)
      return Request(stableId, title(subject.ifBlank { text }, parts.singleOrNull()?.name ?: "Shared item"), url, note, null, parts)
    } catch (e: Exception) {
      parts.forEach { it.file.delete() }
      throw e
    }
  }
  fun displayName(context: Context, uri: Uri): String? = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      val column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
      if (column >= 0 && cursor.moveToFirst()) cursor.getString(column)?.takeIf { it.isNotBlank() } else null
    }
  }.getOrNull()
}

@TauriPlugin
class NativeIntake(private val activity: Activity) : Plugin(activity) {
  init {
    context = activity.applicationContext
    // Class construction is the registration boundary. Wait for Rust's workspace readiness
    // before allowing Share or MediaProjection consent to proceed.
    Handler(Looper.getMainLooper()).post { requestReadinessRetry() }
  }
  private fun requestReadinessRetry(attempt: Int = 0) {
    if (NativeIntake.isReady()) return
    val waiting = NativeIntake.requestReadiness()
    if (waiting && attempt < 150) {
      Handler(Looper.getMainLooper()).postDelayed({ requestReadinessRetry(attempt + 1) }, 100)
    } else if (!NativeIntake.isReady()) {
      NativeBootstrap.fail("Keeper could not open its workspace. Please try again.")
    }
  }
  @Command fun activeWorkspace(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(WorkspaceArgs::class.java)
      val preferences = activity.getSharedPreferences("keeper-native", Context.MODE_PRIVATE)
      if (args.id.isNotEmpty()) {
        // Rust validates the home before asking Android to remember it. A cleared workspace
        // selection must not silently redirect another app's share to an unrelated workspace.
        check(preferences.edit().putString("workspace", args.id).commit()) { "The selected workspace could not be saved." }
      }
      invoke.resolve(JSObject().put("id", preferences.getString("workspace", "")))
    } catch (e: Exception) { invoke.reject(e.message) }
  }
  @Command fun part(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(PartArgs::class.java)
      val request = Incoming.get(args.stableId) ?: throw IllegalArgumentException("This share is no longer available.")
      val part = request.files.getOrNull(args.index) ?: throw IllegalArgumentException("The shared file is missing.")
      invoke.resolve(JSObject().put("name", part.name).put("kind", part.kind))
    } catch (e: Exception) { invoke.reject(e.message) }
  }
  @Command fun capture(invoke: Invoke) {
    // The only route from the account screen is Android's consent activity. Native saving
    // cannot begin here: CaptureService supplies the PNG after MediaProjection consent.
    invoke.resolve(JSObject())
    activity.startActivity(Intent(activity, CaptureActivity::class.java))
  }

  companion object {
    const val MAX_FILE = 25L * 1024 * 1024
    const val MAX_FILES = 20
    const val ACTION_CAPTURE_RESULT = "io.twodb.keeper.CAPTURE_RESULT"
    const val EXTRA_ID = "io.twodb.keeper.INTAKE_ID"
    @Volatile private var context: Context? = null
    private var current: String? = null
    private var ready = false
    private val operation = Any()
    @JvmStatic external fun nativeBegin(input: String): String
    @JvmStatic external fun requestReadiness(): Boolean

    @JvmStatic fun bytes(stableId: String, index: Int): ByteArray {
      val request = Incoming.get(stableId) ?: throw IllegalArgumentException("This share is no longer available.")
      return request.files.getOrNull(index)?.bytes() ?: throw IllegalArgumentException("The shared file is missing.")
    }
    @JvmStatic fun isReady(): Boolean = ready
    @JvmStatic fun context(): Context = context ?: throw IllegalStateException("Keeper is still opening.")

    @JvmStatic fun ready() {
      Handler(Looper.getMainLooper()).post {
        synchronized(this) { ready = true }
        NativeBootstrap.ready()
      }
    }
    @JvmStatic fun failed(message: String) {
      Handler(Looper.getMainLooper()).post { NativeBootstrap.fail(message) }
    }
    @JvmStatic fun complete(json: String) {
      // Rust completes on its worker runtime; all Android UI work stays on the main thread.
      Handler(Looper.getMainLooper()).post {
        val result = JSONObject(json)
        val ok = result.optBoolean("ok")
        val message = result.optString("message", "The share could not be saved.")
        NativeBootstrap.complete(ok)
        current?.let { Incoming.discard(it) }
        current = null
        Toast.makeText(context ?: return@post, message, if (ok) Toast.LENGTH_SHORT else Toast.LENGTH_LONG).show()
      }
    }
    @JvmStatic fun begin(context: Context, request: Incoming.Request?) {
      val id = request?.stableId ?: UUID.randomUUID().toString()
      synchronized(operation) {
        if (!ready) {
          request?.let { Incoming.discard(it.stableId) }
          Toast.makeText(context, "Keeper is still opening. Please try again.", Toast.LENGTH_LONG).show()
          NativeBootstrap.complete(false)
          return
        }
        if (current != null) {
          Toast.makeText(context, "Another share is already being saved.", Toast.LENGTH_LONG).show()
          request?.let { Incoming.discard(it.stableId) }
          return
        }
        current = id
      }
      // The bytes must be visible to Rust before nativeBegin starts reading parts. This
      // process-local handoff is acknowledged only after the encrypted workspace commits.
      request?.let { Incoming.put(it) }
      save(context, request)
    }
    private fun save(context: Context, request: Incoming.Request?) {
      try {
        val input = if (request == null) {
          JSONObject().put("stableId", current).put("title", screenshotTitle()).put("url", "").put("note", "Screenshot captured with Android's consent.").put("files", 1)
        } else {
          JSONObject().put("stableId", request.stableId).put("title", request.title).put("url", request.url).put("note", request.note)
            .put("board", request.board ?: JSONObject.NULL).put("files", request.files.size)
        }
        val error = nativeBegin(input.toString())
        if (error.isNotEmpty()) throw IllegalStateException(error)
      } catch (e: Exception) {
        current?.let { Incoming.discard(it) }
        current = null
        Toast.makeText(context, e.message ?: "The share could not be saved.", Toast.LENGTH_LONG).show()
        NativeBootstrap.complete(false)
      }
    }
    fun screenshotTitle(): String = "Screenshot " + java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.getDefault()).format(java.util.Date())
    fun screenshotId(): String = UUID.randomUUID().toString()
  }
}
