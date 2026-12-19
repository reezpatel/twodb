package io.twodb.engage

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import org.json.JSONArray
import org.json.JSONObject

/**
 * The WebView's single door into Kotlin: `call(method, argsJson) -> json`. Rust forwards the Tauri
 * command `native_call` here on Android's UI thread, so every method must be quick; the SMS upload
 * itself runs in WorkManager, never here.
 */
object NativeBridge {
    private const val CUSTOM_TABS_SERVICE_ACTION = "android.support.customtabs.action.CustomTabsService"

    @Volatile private var appContext: Context? = null

    fun install(context: Context) {
        appContext = context.applicationContext
    }

    @JvmStatic
    fun context(): Context = appContext ?: error("NativeBridge.install() was not called")

    @JvmStatic
    fun call(method: String, argsJson: String): String {
        val ctx = context()
        val args = runCatching { JSONObject(argsJson) }.getOrDefault(JSONObject())
        return when (method) {
            "session.get" -> SessionVault.load(ctx)?.toJson() ?: "null"
            "session.save" -> {
                val session = Session.fromJson(args.toString()) ?: error("invalid session")
                SmsStore.get(ctx).adoptOwner("${session.base}|${session.workspaceId}|${session.userName}")
                SessionVault.save(ctx, session)
                SmsUploader.enqueue(ctx) // anything captured while signed out can go now
                "true"
            }
            "session.clear" -> { SessionVault.clear(ctx); "true" }
            "sms.status" -> status(ctx).toString()
            "sms.queue" -> SmsStore.toJson(SmsStore.get(ctx).unsent())
            "sms.flush" -> { SmsUploader.enqueue(ctx); "true" }
            "sms.retryFailed" -> { SmsStore.get(ctx).retryFailed(); SmsUploader.enqueue(ctx); "true" }
            "sms.discard" -> { SmsStore.get(ctx).discard(args.getLong("id")); "true" }
            "permissions.request" -> { requestPermissions(); "true" }
            "settings.battery" -> { openBatterySettings(ctx); "true" }
            "settings.app" -> { openAppSettings(ctx); "true" }
            "browser.open" -> openInBrowser(args.getString("url")).toString()
            else -> error("unknown native method: $method")
        }
    }

    private fun granted(ctx: Context, permission: String) = ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED

    private fun status(ctx: Context): JSONObject {
        val store = SmsStore.get(ctx)
        val power = ctx.getSystemService(PowerManager::class.java)
        return JSONObject()
            .put("receiveSms", granted(ctx, Manifest.permission.RECEIVE_SMS))
            .put("notifications", Notifier.notificationsAllowed(ctx))
            .put("batteryUnrestricted", power?.isIgnoringBatteryOptimizations(ctx.packageName) ?: false)
            .put("pending", store.count("pending"))
            .put("failed", store.count("failed"))
            .put("lastUploadAt", store.meta("lastUploadAt")?.toLongOrNull() ?: JSONObject.NULL)
            .put("lastError", store.meta("lastError")?.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
    }

    /** Asks for everything the SMS path needs. The answer arrives in the Activity; the UI re-reads `sms.status` on resume. */
    private fun requestPermissions() {
        val activity = MainActivity.current ?: return
        val wanted = buildList {
            add(Manifest.permission.RECEIVE_SMS)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }.filter { !granted(activity, it) }
        if (wanted.isNotEmpty()) ActivityCompat.requestPermissions(activity, wanted.toTypedArray(), 1)
    }

    /** OEMs (ColorOS, MIUI …) kill background apps; without this exemption SMS can be missed. */
    private fun openBatterySettings(ctx: Context) {
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { ctx.startActivity(direct) }.onFailure {
            ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    private fun openAppSettings(ctx: Context) {
        ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /**
     * Opens `url` in a Custom Tab pinned to a real browser package — NOT the TwoDB PWA/WebAPK, which
     * would intercept the Console URL and could not hand the `engage://auth` redirect back to us.
     */
    private fun openInBrowser(url: String): Boolean {
        val context = context()
        val uri = url.toUri()
        val view = Intent(Intent.ACTION_VIEW, uri)
        val browsers = context.packageManager.queryIntentActivities(Intent(CUSTOM_TABS_SERVICE_ACTION), 0)
            .map { it.activityInfo.packageName }
            .filter { it != context.packageName }
            .sortedBy { pkg -> when (pkg) { defaultBrowserPackage(view) -> 0; "com.android.chrome" -> 1; else -> 2 } }
        for (pkg in browsers) {
            try {
                val intent = CustomTabsIntent.Builder().setShowTitle(true).build().intent.setData(uri).setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                return true
            } catch (_: Exception) {
                // This browser cannot handle it — try the next one.
            }
        }
        return try {
            context.startActivity(view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun defaultBrowserPackage(view: Intent): String? {
        val pkg = context().packageManager.resolveActivity(view, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName ?: return null
        return if (pkg == "android" || pkg.startsWith("org.chromium.webapk")) null else pkg
    }
}
