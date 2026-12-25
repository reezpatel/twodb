package io.twodb.unpack

import android.os.Build
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class MainActivity : FlutterActivity() {
    private val channelName = "io.twodb.unpack/native"
    private var channel: MethodChannel? = null
    private var nativeService: String? = null
    private val workers: ExecutorService = Executors.newCachedThreadPool { runnable ->
        Thread(runnable, "unpack-rust").apply { isDaemon = true }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
        channel?.setMethodCallHandler { call, result ->
            workers.execute {
                try {
                    val args = call.arguments as? Map<*, *> ?: emptyMap<String, Any?>()
                    when (call.method) {
                        "open" -> {
                            ensureService()
                            val arguments = JSONObject(mapOf(
                                "folder" to File(filesDir, "rust").absolutePath,
                                "appLink" to "unpack://signed-in",
                            ))
                            result.success(nativeService?.let { NativeRust.openAndroid(it, arguments.toString()) })
                        }
                        "watchNext" -> result.success(callNative("watchNext", JSONObject(args)))
                        "close" -> {
                            nativeService?.let { result.success(NativeRust.closeService(it)) }
                            nativeService = null
                        }
                        "deviceName" -> result.success(Build.MODEL ?: "Android phone")
                        else -> result.success(callNative(call.method, JSONObject(args)))
                    }
                } catch (error: Throwable) {
                    // Never log args/results: they may contain inventory or sign-in data.
                    result.error("NATIVE_HOST", error::class.java.simpleName, null)
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (nativeService != null) callNative("setInFront", JSONObject(mapOf("inFront" to true)))
    }

    override fun onPause() {
        if (nativeService != null) callNative("setInFront", JSONObject(mapOf("inFront" to false)))
        super.onPause()
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        channel?.setMethodCallHandler(null)
        channel = null
        nativeService?.let { NativeRust.closeService(it) }
        nativeService = null
        workers.shutdownNow()
        super.cleanUpFlutterEngine(flutterEngine)
    }

    private fun ensureService() {
        if (nativeService == null) {
            val envelope = JSONObject(NativeRust.newService())
            nativeService = envelope.getString("value")
        }
    }

    private fun callNative(method: String, args: JSONObject): String {
        ensureService()
        return NativeRust.call(nativeService!!, method, args.toString())
    }
}
