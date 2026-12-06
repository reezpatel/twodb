package io.twodb.twochat.native

import android.content.Context
import android.os.Build
import com.google.firebase.messaging.FirebaseMessaging
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/** Registers only the opaque FCM token; never sends the user's bearer token to Firebase. */
object DeviceRegistration {
  fun refresh(context: Context) { FirebaseMessaging.getInstance().token.addOnSuccessListener { sync(context, it) } }
  fun sync(context: Context, token: String) {
    val store = SessionStore(context)
    val session = store.session ?: return
    Thread {
      runCatching {
        val body = JSONObject().put("token", token).put("platform", "android").put("deviceLabel", "${Build.MANUFACTURER} ${Build.MODEL}")
        val request = Request.Builder().url("${session.consoleUrl.trimEnd('/')}/apps/twodb/api/notify/native-devices?app=twochat")
          .put(body.toString().toRequestBody("application/json".toMediaType())).header("Authorization", "Bearer ${session.token}").build()
        OkHttpClient().newCall(request).execute().close()
      }
    }.start()
  }
  fun remove(context: Context) {
    val session = SessionStore(context).session ?: return
    FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
      Thread { runCatching {
        val request = Request.Builder().url("${session.consoleUrl.trimEnd('/')}/apps/twodb/api/notify/native-devices?app=twochat")
          .delete(JSONObject().put("token", token).toString().toRequestBody("application/json".toMediaType())).header("Authorization", "Bearer ${session.token}").build()
        OkHttpClient().newCall(request).execute().close()
      } }.start()
    }
  }
}

