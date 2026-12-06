package io.twodb.twochat.native

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.webkit.WebView
import androidx.browser.customtabs.CustomTabsIntent
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

@TauriPlugin
class TwoChatPlugin(private val activity: Activity) : Plugin(activity) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  lateinit var api: TwoChatApi
    private set
  private var consoleUrl = "http://localhost:6500"
  private var pendingCallback: Uri? = null

  override fun load(webView: WebView) {
    super.load(webView)
    instance = this
    api = TwoChatApi(SessionStore(activity))
    getConfig(Config::class.java).consoleUrl?.let { consoleUrl = it }
    activity.intent?.data?.let { pendingCallback = it }
    CallController.get(activity).onEvent = { name, data -> emit(name, data) }
    if (api.sessionUser() != null) DeviceRegistration.refresh(activity)
  }
  fun pollCallback() { pendingCallback?.let { emit("nativeAuthChanged", JSONObject()) } }
  override fun onNewIntent(intent: Intent) {
    intent.data?.takeIf { it.scheme == "twochat" && it.host == "oauth" }?.let { pendingCallback = it }
  }
  @Command fun login(invoke: Invoke) {
    val verifier = Pkce.newVerifier(); val state = Pkce.newState(); api.store.savePending(verifier, state, consoleUrl)
    val url = Uri.parse("$consoleUrl/authorize").buildUpon().appendQueryParameter("redirect_uri", "twochat://oauth/callback")
      .appendQueryParameter("code_challenge", Pkce.challenge(verifier)).appendQueryParameter("state", state).build()
    CustomTabsIntent.Builder().build().launchUrl(activity, url); invoke.resolve()
  }
  @Command fun restoreSession(invoke: Invoke) {
    scope.launch {
      try {
        pendingCallback?.let { callback ->
          val (verifier, state, console) = api.store.pending() ?: return@let null
          if (callback.getQueryParameter("state") != state) throw IllegalStateException("Sign-in state mismatch")
          val code = callback.getQueryParameter("code") ?: throw IllegalStateException("Sign-in was cancelled")
          api.store.session = api.exchange(console, code, verifier)
          pendingCallback = null; api.store.clearPending()
        }
        val user = api.sessionUser()
        if (user == null) api.store.session = null else DeviceRegistration.refresh(activity)
        invoke.resolve(JSObject().put("authenticated", user != null).put("user", user?.let { JSObject(it.toString()) }))
      } catch (e: Exception) { invoke.reject(e.message) }
    }
  }
  @Command fun httpRequest(invoke: Invoke) {
    val args = invoke.parseArgs(HttpArgs::class.java)
    scope.launch {
      try {
        val url = okhttp3.HttpUrl.get(args.url)
        val origin = okhttp3.HttpUrl.get(consoleUrl)
        val allowedPath = url.encodedPath.startsWith("/apps/twochat/") || url.encodedPath.startsWith("/apps/twodb/api/notify/") || url.encodedPath == "/api/auth/get-session"
        if (url.scheme != origin.scheme || url.host != origin.host || url.port != origin.port || !allowedPath) throw IllegalArgumentException("Native request is outside TwoChat's allowed API")
        val session = api.store.session ?: throw IllegalStateException("Sign in to TwoChat first")
        val body = args.body?.toRequestBody("application/json".toMediaType())
        val req = Request.Builder().url(url).method(args.method, body).header("Authorization", "Bearer ${session.token}").build()
        api.http.newCall(req).execute().use { response ->
          invoke.resolve(JSObject().put("status", response.code).put("body", response.body?.string().orEmpty()).put("headers", JSObject()))
        }
      } catch (e: Exception) { invoke.reject(e.message) }
    }
  }
  @Command fun logout(invoke: Invoke) { DeviceRegistration.remove(activity); api.store.session = null; invoke.resolve() }
  @Command fun startCall(invoke: Invoke) = callCommand(invoke, true)
  @Command fun answerCall(invoke: Invoke) = callCommand(invoke, false)
  private fun callCommand(invoke: Invoke, start: Boolean) {
    val args = invoke.parseArgs(CallArgs::class.java)
    scope.launch {
      try {
        val body = JSONObject().put("video", args.video).apply { args.callId?.let { put("callId", it) } }
        val session = if (start) {
          api.call("/channels/${args.channelId}/call", "PUT", body)
          JSONObject().put("callId", api.call("/channels/${args.channelId}/call", "GET").getJSONObject("call").getString("callId")).put("pending", true)
        } else api.call("/channels/${args.channelId}/call/join", "POST", body)
        val call = CallController.get(activity)
        call.callerName = args.callerName ?: "TwoChat"
        call.connect(session); invoke.resolve(JSObject(session.toString()))
      } catch (e: Exception) { invoke.reject(e.message) }
    }
  }
  @Command fun endCall(invoke: Invoke) { endCurrentCall(); invoke.resolve() }
  @Command fun setMuted(invoke: Invoke) { setMuted(invoke.parseArgs(EnabledArgs::class.java).enabled) ; invoke.resolve() }
  @Command fun setCameraEnabled(invoke: Invoke) { CallController.get(activity).setCamera(invoke.parseArgs(EnabledArgs::class.java).enabled); invoke.resolve() }
  fun setMuted(muted: Boolean) { CallController.get(activity).setMuted(muted) }
  fun toggleCamera() { CallController.get(activity).setCamera(true) }
  fun endCurrentCall() {
    val call = CallController.get(activity)
    call.channelId?.let { channel -> scope.launch { runCatching { api.call("/channels/$channel/call", "DELETE", JSONObject()) } } }
    call.disconnect()
  }
  fun shutdown() { scope.cancel(); if (instance === this) instance = null; super.onDestroy() }
  companion object {
    var instance: TwoChatPlugin? = null
      private set
    fun emit(event: String, payload: JSONObject) { instance?.trigger(event, JSObject(payload.toString())) }
  }
}

class Config { var consoleUrl: String? = null }
class CallArgs { lateinit var channelId: String; var video: Boolean = true; var callId: String? = null; var callerName: String? = null }
class EnabledArgs { var enabled: Boolean = false }
class HttpArgs { lateinit var url: String; var method: String = "GET"; var headers: Map<String, String> = emptyMap(); var body: String? = null }

