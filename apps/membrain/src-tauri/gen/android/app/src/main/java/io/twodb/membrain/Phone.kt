package io.twodb.membrain

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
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
class Counted {
  var count: Int = 0
}

@InvokeArg
class Pathed {
  lateinit var path: String
  var name: String? = null
}

@InvokeArg
class Linked {
  lateinit var address: String
}

@InvokeArg
class WorkspaceArgs {
  lateinit var id: String
}

@InvokeArg
class HubApproveArgs {
  lateinit var server: String
  lateinit var code: String
  var appName: String? = null
  var workspace: String? = null
}

/** Only Rust can call this private plugin. It never becomes a web-view command. */
@TauriPlugin
class Phone(private val activity: Activity) : Plugin(activity) {
  private val kept get() = activity.getSharedPreferences("secrets", Context.MODE_PRIVATE)
  private val prefs get() = activity.getSharedPreferences("membrain-native", Context.MODE_PRIVATE)

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(KEY, null) as SecretKey?)?.let { return it }
    val made = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    made.init(
      KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    )
    return made.generateKey()
  }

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
    check(kept.edit().putString(args.name, Base64.encodeToString(all, Base64.NO_WRAP)).commit()) {
      "it could not be written"
    }
    JSObject()
  }

  @Command
  fun deleteSecret(invoke: Invoke) = answer(invoke) {
    check(kept.edit().remove(invoke.parseArgs(Named::class.java).name).commit()) {
      "it could not be written"
    }
    JSObject()
  }

  @Command
  fun openPage(invoke: Invoke) = answer(invoke) {
    val address = invoke.parseArgs(Linked::class.java).address
    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(address)))
    JSObject()
  }

  @Command
  fun activeWorkspace(invoke: Invoke) = answer(invoke) {
    val id = invoke.parseArgs(WorkspaceArgs::class.java).id
    check(prefs.edit().putString("workspace", id).commit()) { "The workspace could not be saved." }
    JSObject()
  }

  @Command
  fun forgetWorkspace(invoke: Invoke) = answer(invoke) {
    val id = invoke.parseArgs(WorkspaceArgs::class.java).id
    if (prefs.getString("workspace", "") == id) {
      check(prefs.edit().remove("workspace").commit()) { "The removed workspace could not be cleared." }
    }
    JSObject()
  }

  @Command
  fun name(invoke: Invoke) = answer(invoke) {
    val own = Settings.Global.getString(activity.contentResolver, Settings.Global.DEVICE_NAME)
    JSObject().put("name", own?.takeIf { it.isNotBlank() } ?: Build.MODEL)
  }

  @Command
  fun badge(invoke: Invoke) = answer(invoke) {
    val manager = activity.getSystemService(NotificationManager::class.java)
    val old = manager.getNotificationChannel("Default")
    val channel = NotificationChannel("Default", old?.name ?: "Default", old?.importance ?: NotificationManager.IMPORTANCE_DEFAULT)
    channel.setShowBadge(invoke.parseArgs(Counted::class.java).count > 0)
    manager.createNotificationChannel(channel)
    JSObject()
  }

  @Command
  fun showFile(invoke: Invoke) = answer(invoke) {
    val args = invoke.parseArgs(Pathed::class.java)
    val file = File(args.path)
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
    val kind = args.name?.substringAfterLast('.', "")?.lowercase()?.let {
      MimeTypeMap.getSingleton().getMimeTypeFromExtension(it)
    }
    activity.startActivity(
      Intent.createChooser(
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, kind ?: "*/*")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
        "Open attachment"
      )
    )
    JSObject()
  }

  @Command
  fun hubAccounts(invoke: Invoke) = answer(invoke) {
    val list = app.tauri.plugin.JSArray()
    try {
      activity.contentResolver.query(Uri.parse("content://io.twodb.hub.auth/accounts"), null, null, null, null)?.use { c ->
        val iId = c.getColumnIndex("id")
        val iServer = c.getColumnIndex("server")
        val iUser = c.getColumnIndex("user")
        val iUserName = c.getColumnIndex("user_name")
        val iWorkspace = c.getColumnIndex("workspace")
        val iWorkspaceName = c.getColumnIndex("workspace_name")
        val iActive = c.getColumnIndex("active")
        while (iId >= 0 && iServer >= 0 && iWorkspace >= 0 && c.moveToNext()) {
          list.put(
            JSObject()
              .put("id", c.getString(iId).orEmpty())
              .put("server", c.getString(iServer).orEmpty())
              .put("user", if (iUser >= 0) c.getString(iUser).orEmpty() else "")
              .put("userName", if (iUserName >= 0) c.getString(iUserName).orEmpty() else "")
              .put("workspace", c.getString(iWorkspace).orEmpty())
              .put("workspaceName", if (iWorkspaceName >= 0) c.getString(iWorkspaceName).orEmpty() else "")
              .put("active", iActive >= 0 && c.getInt(iActive) != 0)
          )
        }
      }
    } catch (_: Exception) {}
    JSObject().put("accounts", list)
  }

  @Command
  fun approveWithHub(invoke: Invoke) = answer(invoke) {
    val args = invoke.parseArgs(HubApproveArgs::class.java)
    val intent = Intent("io.twodb.hub.ACTION_SIGN_IN").apply {
      setPackage("io.twodb.hub")
      putExtra("server", args.server)
      putExtra("code", args.code)
      putExtra("app_name", args.appName ?: "TwoDB")
      if (!args.workspace.isNullOrBlank()) putExtra("workspace", args.workspace)
    }
    @Suppress("DEPRECATION")
    activity.startActivityForResult(intent, 27421)
    JSObject()
  }

  companion object {
    private const val KEY = "twodb.membrain"
    private const val CIPHER = "AES/GCM/NoPadding"
    private const val IV = 12
  }
}
