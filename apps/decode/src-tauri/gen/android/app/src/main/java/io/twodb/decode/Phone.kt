package io.twodb.decode

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.WebView
import androidx.core.content.IntentCompat
import app.tauri.Logger
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class Named {
  lateinit var name: String
  var value: String? = null
}

@InvokeArg
class HubApproveArgs {
  lateinit var server: String
  lateinit var code: String
  var appName: String? = null
  var workspace: String? = null
}

@InvokeArg
class Told {
  lateinit var tell: Channel
}

/** What the Rust side cannot do itself. Only that side can call it, not the page. */
@TauriPlugin
class Phone(private val activity: Activity) : Plugin(activity) {
  private val kept get() = activity.getSharedPreferences("secrets", Context.MODE_PRIVATE)
  private var given: JSObject? = null
  private var tell: Channel? = null

  /** It never leaves the keystore of the phone, and is gone when the app is. */
  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(KEY, null) as SecretKey?)?.let { return it }
    val made = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    val how = KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
    made.init(how.setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
    return made.generateKey()
  }

  /** An error must not look as if there was nothing. */
  private fun answer(invoke: Invoke, work: () -> JSObject) {
    try {
      invoke.resolve(work())
    } catch (e: Exception) {
      invoke.reject("${e.javaClass.simpleName}: ${e.message}")
    }
  }

  @Command
  fun getSecret(invoke: Invoke) = answer(invoke) {
    val name = invoke.parseArgs(Named::class.java).name
    val out = JSObject()
    kept.getString(name, null)?.let {
      val all = Base64.decode(it, Base64.NO_WRAP)
      val cipher = Cipher.getInstance(CIPHER)
      cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, all, 0, IV))
      // So that nobody can put one in the place of another.
      cipher.updateAAD(name.toByteArray())
      out.put("value", String(cipher.doFinal(all, IV, all.size - IV)))
    }
    out
  }

  @Command
  fun setSecret(invoke: Invoke) = answer(invoke) {
    val args = invoke.parseArgs(Named::class.java)
    val cipher = Cipher.getInstance(CIPHER)
    cipher.init(Cipher.ENCRYPT_MODE, key())
    cipher.updateAAD(args.name.toByteArray())
    val all = cipher.iv + cipher.doFinal(args.value!!.toByteArray())
    check(kept.edit().putString(args.name, Base64.encodeToString(all, Base64.NO_WRAP)).commit()) { "it could not be written" }
    JSObject()
  }

  @Command
  fun deleteSecret(invoke: Invoke) = answer(invoke) {
    check(kept.edit().remove(invoke.parseArgs(Named::class.java).name).commit()) { "it could not be written" }
    JSObject()
  }

  @Command
  fun name(invoke: Invoke) = answer(invoke) {
    val own = Settings.Global.getString(activity.contentResolver, Settings.Global.DEVICE_NAME)
    JSObject().put("name", own?.takeIf { it.isNotBlank() } ?: Build.MODEL)
  }

  /** Tells when another app gives something. */
  @Command
  fun whenGiven(invoke: Invoke) {
    tell = invoke.parseArgs(Told::class.java).tell
    invoke.resolve()
  }

  /** What another app gave last, once. */
  @Command
  fun takeGiven(invoke: Invoke) {
    val now = given
    given = null
    invoke.resolve(now ?: JSObject())
  }

  override fun load(webView: WebView) {
    super.load(webView)
    File(activity.cacheDir, "given").deleteRecursively()
    take(activity.intent)
  }

  override fun onNewIntent(intent: Intent) = take(intent)

  private fun take(intent: Intent) {
    if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return
    // Opened again from the list of apps, it has the same intent once more.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    val files = when (intent.action) {
      Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
      else -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) ?: listOf()
    }
    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: ""
    // Large ones take a while, and this is the thread of the screen.
    Thread {
      val folder = File(activity.cacheDir, "given/${System.nanoTime()}").apply { mkdirs() }
      val all = JSArray()
      files.take(MOST).forEachIndexed { n, uri -> all.put(copy(uri, File(folder, "$n"))) }
      val now = JSObject().put("text", text).put("files", all)
      activity.runOnUiThread {
        given = now
        tell?.send(JSObject())
      }
    }.start()
  }

  private fun copy(uri: Uri, to: File): JSObject = try {
    // Only what other apps give. A path could be one of our own files.
    require(uri.scheme == "content" && uri.authority?.startsWith(activity.packageName) != true)
    val name = activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
    var size = 0L
    activity.contentResolver.openInputStream(uri)!!.use { from ->
      to.outputStream().use { out ->
        val part = ByteArray(1 shl 16)
        while (size <= LARGEST) {
          val n = from.read(part)
          if (n < 0) break
          out.write(part, 0, n)
          size += n
        }
      }
    }
    JSObject().put("name", name ?: "File").put("kind", activity.contentResolver.getType(uri) ?: "application/octet-stream").put("path", to.path).put("problem", if (size > LARGEST) "large" else null)
  } catch (e: Exception) {
    Logger.warn("a shared file cannot be read: $e")
    JSObject().put("name", "File").put("kind", "").put("path", to.path).put("problem", "unreadable")
  }

  @Command fun hubAccounts(invoke: Invoke) = answer(invoke) {
    val list = app.tauri.plugin.JSArray()
    try {
      activity.contentResolver.query(android.net.Uri.parse("content://io.twodb.hub.auth/accounts"), null, null, null, null)?.use { c ->
        val iId = c.getColumnIndex("id"); val iServer = c.getColumnIndex("server"); val iUser = c.getColumnIndex("user")
        val iUserName = c.getColumnIndex("user_name"); val iWorkspace = c.getColumnIndex("workspace"); val iWorkspaceName = c.getColumnIndex("workspace_name"); val iActive = c.getColumnIndex("active")
        while (iId >= 0 && iServer >= 0 && iWorkspace >= 0 && c.moveToNext()) {
          list.put(JSObject().put("id", c.getString(iId).orEmpty()).put("server", c.getString(iServer).orEmpty())
            .put("user", if (iUser >= 0) c.getString(iUser).orEmpty() else "").put("userName", if (iUserName >= 0) c.getString(iUserName).orEmpty() else "")
            .put("workspace", c.getString(iWorkspace).orEmpty()).put("workspaceName", if (iWorkspaceName >= 0) c.getString(iWorkspaceName).orEmpty() else "")
            .put("active", iActive >= 0 && c.getInt(iActive) != 0))
        }
      }
    } catch (_: Exception) {}
    JSObject().put("accounts", list)
  }
  @Command fun approveWithHub(invoke: Invoke) = answer(invoke) {
    val args = invoke.parseArgs(HubApproveArgs::class.java)
    val intent = Intent("io.twodb.hub.ACTION_SIGN_IN").apply {
      setPackage("io.twodb.hub"); putExtra("server", args.server); putExtra("code", args.code)
      putExtra("app_name", args.appName ?: "Decode"); if (!args.workspace.isNullOrBlank()) putExtra("workspace", args.workspace)
    }
    @Suppress("DEPRECATION")
    activity.startActivityForResult(intent, 27421)
    JSObject()
  }

  private companion object {
    const val KEY = "decode"
    const val CIPHER = "AES/GCM/NoPadding"
    const val IV = 12
    const val MOST = 10
    /** As the worker takes it. */
    const val LARGEST = 20L * 1000 * 1000
  }
}
