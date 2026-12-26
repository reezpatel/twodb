package io.twodb.keeper

import android.content.Intent
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var host: KeeperHost? = null
    private var channel: MethodChannel? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        host = KeeperHost()
        NativeSecrets.initialize(this)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val keeper = host ?: KeeperHost().also { host = it }
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "io.twodb.keeper/native").also { methodChannel ->
            methodChannel.setMethodCallHandler { call, result ->
                keeper.dispatch(call.method, call.arguments) { value -> runOnUiThread { result.success(value) } }
            }
        }
        keeper.attach { event, arguments, acknowledged ->
            runOnUiThread {
                channel?.invokeMethod(event, arguments, object : MethodChannel.Result {
                    // Delivery is not persistence. Only null means Dart returned
                    // without throwing after its encrypted draft was saved.
                    override fun success(result: Any?) = acknowledged(result == null)
                    override fun error(code: String, message: String?, details: Any?) = acknowledged(false)
                    override fun notImplemented() = acknowledged(false)
                })
            }
        }
        keeper.handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        host?.handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        host?.foreground(true)
    }

    override fun onPause() {
        host?.foreground(false)
        super.onPause()
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        channel?.setMethodCallHandler(null)
        channel = null
        host?.detach()
        host = null
        super.cleanUpFlutterEngine(flutterEngine)
    }
}
