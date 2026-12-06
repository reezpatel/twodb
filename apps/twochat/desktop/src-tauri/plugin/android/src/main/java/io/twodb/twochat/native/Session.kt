package io.twodb.twochat.native

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.TimeUnit

data class NativeSession(val token: String, val expiresAt: String, val consoleUrl: String)

/** Tokens never enter the Tauri WebView or localStorage. */
class SessionStore(private val context: Context) {
  private val prefs: SharedPreferences = EncryptedSharedPreferences.create(
    context, "twochat-session",
    MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
  )
  var session: NativeSession?
    get() {
      val token = prefs.getString("token", null) ?: return null
      val expiresAt = prefs.getString("expiresAt", null) ?: return null
      val consoleUrl = prefs.getString("consoleUrl", null) ?: return null
      return NativeSession(token, expiresAt, consoleUrl)
    }
    set(value) {
      prefs.edit().apply {
        if (value == null) clear() else putString("token", value.token).putString("expiresAt", value.expiresAt).putString("consoleUrl", value.consoleUrl)
      }.apply()
    }
}

object Pkce {
  private val random = SecureRandom()
  private fun randomUrlSafe(size: Int): String {
    val data = ByteArray(size); random.nextBytes(data)
    return android.util.Base64.encodeToString(data, android.util.Base64.URL_SAFE or android.util.Base64.NO_PADDING or android.util.Base64.NO_WRAP)
  }
  fun newVerifier(): String = randomUrlSafe(48)
  fun newState(): String = randomUrlSafe(24)
  fun challenge(verifier: String): String = android.util.Base64.encodeToString(
    MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()),
    android.util.Base64.URL_SAFE or android.util.Base64.NO_PADDING or android.util.Base64.NO_WRAP,
  )
}

class TwoChatApi(val store: SessionStore) {
  val http = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build()
  private fun session() = store.session ?: throw IllegalStateException("Sign in to TwoChat first")
  private fun request(path: String, method: String = "GET", body: JSONObject? = null): Request {
    val s = session()
    val base = s.consoleUrl.trimEnd('/').toHttpUrl()
    val url = base.newBuilder().encodedPath("/apps/twochat/api$path").build()
    return Request.Builder().url(url).header("Authorization", "Bearer ${s.token}").header("Accept", "application/json")
      .method(method, body?.toString()?.toRequestBody("application/json".toMediaType())).build()
  }
  fun call(path: String, method: String = "GET", body: JSONObject? = null): JSONObject {
    http.newCall(request(path, method, body)).execute().use { response ->
      val raw = response.body?.string().orEmpty()
      if (!response.isSuccessful) throw IllegalStateException(JSONObject(raw).optString("error", "TwoChat request failed (${response.code})"))
      return if (raw.isBlank()) JSONObject() else JSONObject(raw)
    }
  }
  fun sessionUser(): JSONObject? {
    val s = store.session ?: return null
    val req = Request.Builder().url("${s.consoleUrl.trimEnd('/')}/api/auth/get-session").header("Authorization", "Bearer ${s.token}").build()
    http.newCall(req).execute().use { response ->
      if (!response.isSuccessful) return null
      return JSONObject(response.body?.string().orEmpty()).optJSONObject("user")
    }
  }
  fun exchange(consoleUrl: String, code: String, verifier: String): NativeSession {
    val body = JSONObject().put("code", code).put("codeVerifier", verifier).put("redirectUri", "twochat://oauth/callback")
    val req = Request.Builder().url("${consoleUrl.trimEnd('/')}/registry/oauth/token").post(body.toString().toRequestBody("application/json".toMediaType())).build()
    http.newCall(req).execute().use { response ->
      val raw = response.body?.string().orEmpty()
      if (!response.isSuccessful) throw IllegalStateException("Sign-in exchange failed (${response.code})")
      val data = JSONObject(raw)
      return NativeSession(data.getString("accessToken"), data.getString("expiresAt"), consoleUrl)
    }
  }
}

  fun savePending(verifier: String, state: String, consoleUrl: String) = context.getSharedPreferences("twochat-login", Context.MODE_PRIVATE).edit().putString("verifier", verifier).putString("state", state).putString("consoleUrl", consoleUrl).apply()
  fun pending(): Triple<String, String, String>? {
    val prefs = context.getSharedPreferences("twochat-login", Context.MODE_PRIVATE)
    val verifier = prefs.getString("verifier", null); val state = prefs.getString("state", null); val console = prefs.getString("consoleUrl", null)
    return if (verifier != null && state != null && console != null) Triple(verifier, state, console) else null
  }
  fun clearPending() = context.getSharedPreferences("twochat-login", Context.MODE_PRIVATE).edit().clear().apply()
}

fun JSONObject.toMap(): Map<String, String> = keys().asSequence().associateWith { get(it).toString() }

