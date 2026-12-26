package io.twodb.keeper

import android.content.Intent
import android.os.Build
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** JNI host. A queued intent is never itself claimed to be durable. */
class KeeperHost {
    private val workers: ExecutorService = Executors.newCachedThreadPool { runnable ->
        Thread(runnable, "keeper-rust").apply { isDaemon = true }
    }
    private var service: String? = null
    private val pending = mutableListOf<Map<String, Any?>>()
    private var nextIntakeId = 0L
    @Volatile private var flutter: ((String, Map<String, Any?>, (Boolean) -> Unit) -> Unit)? = null

    fun attach(events: (String, Map<String, Any?>, (Boolean) -> Unit) -> Unit) {
        flutter = events
        // repositoryReady explicitly starts both watch and durable intake.
    }

    fun detach() {
        flutter = null
        service?.let {
            try { NativeRust.closeService(it) } catch (_: Throwable) { }
        }
        service = null
        workers.shutdownNow()
    }

    fun dispatch(method: String, arguments: Any?, reply: (Any?) -> Unit) {
        if (method == "repositoryReady") {
            repositoryReady()
            reply(envelope(true))
            return
        }
        if (method == "deviceName" || method == "takeIntake") {
            // Intake is pushed below, not a repository command sent to Rust.
            reply(if (method == "takeIntake") envelope(emptyList<Any>()) else envelope(Build.MODEL ?: "Android phone"))
            return
        }
        workers.execute {
            try {
                val args = when (arguments) {
                    is Map<*, *> -> JSONObject(arguments)
                    null -> JSONObject()
                    else -> throw IllegalArgumentException("Arguments must be a map")
                }
                if (!NativeRust.available()) {
                    reply(errorEnvelope("bridge.unavailable", "libkeeper_client is not bundled with this Android build. Keeper cannot open encrypted storage or save anything."))
                    return@execute
                }
                ensureService()
                val result = when (method) {
                    "open" -> {
                        args.put("appLink", "keeper://signed-in")
                        NativeRust.openAndroid(service!!, args.toString())
                    }
                    "close" -> {
                        val response = NativeRust.closeService(service!!)
                        service = null
                        response
                    }
                    else -> callNative(method, args)
                }
                reply(result)
            } catch (_: Throwable) {
                // Never log private URL/title/note arguments or native responses.
                reply(errorEnvelope("native.host", "The Keeper native host could not complete this operation. No success is assumed.", retriable = true))
            }
        }
    }

    /** Flutter has an open native repository and can now receive row/intake events. */
    fun repositoryReady() {
        flushPending()
    }

    fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val share = if (intent.action == Intent.ACTION_SEND && intent.type?.startsWith("text/") == true) {
            intent.getStringExtra(Intent.EXTRA_TEXT)
        } else null
        val link = if (intent.action == Intent.ACTION_VIEW) intent.dataString else null
        if (share == null && link == null) return
        val event = if (share != null) {
            mapOf("kind" to "share", "text" to share.take(MAX_SHARE_CHARS))
        } else {
            mapOf("kind" to "deepLink", "url" to link?.take(MAX_LINK_CHARS))
        }
        val id = synchronized(this) {
            val id = ++nextIntakeId
            pending.add(event + ("intakeId" to id))
            id
        }
        if (flutter != null) sendIntake(id, event)
    }

    private fun flushPending() {
        val queued = synchronized(this) { pending.toList() }
        for (event in queued) {
            val id = (event["intakeId"] as? Number)?.toLong() ?: continue
            sendIntake(id, event.filterKeys { it != "intakeId" })
        }
    }

    private fun sendIntake(id: Long, event: Map<String, Any?>) {
        val active = flutter ?: return
        active("saveIntake", event) { accepted ->
            // A Flutter error, malformed result, or non-null error envelope keeps
            // the same intake queued. Only an explicit successful null is durable.
            if (accepted) removeIntake(id)
        }
    }

    private fun removeIntake(id: Long) {
        synchronized(this) { pending.removeAll { (it["intakeId"] as? Number)?.toLong() == id } }
    }

    fun foreground(value: Boolean) {
        if (service == null || !NativeRust.available()) return
        workers.execute {
            try { callNative("setInFront", JSONObject(mapOf("inFront" to value))) } catch (_: Throwable) { }
        }
    }

    private fun ensureService() {
        if (service == null) {
            val envelope = JSONObject(NativeRust.newService())
            if (!envelope.optBoolean("ok")) throw IllegalStateException("Native service creation failed")
            service = envelope.getString("value")
        }
    }

    private fun callNative(method: String, args: JSONObject): String {
        ensureService()
        return NativeRust.call(service!!, method, args.toString())
    }

    companion object {
        const val MAX_SHARE_CHARS = 32_000
        const val MAX_LINK_CHARS = 8_192
        fun envelope(value: Any): String = JSONObject(mapOf("ok" to true, "value" to value)).toString()
        fun errorEnvelope(code: String, message: String, retriable: Boolean = false): String = JSONObject(mapOf(
            "ok" to false,
            "error" to mapOf("code" to code, "message" to message, "retriable" to retriable, "offline" to false),
        )).toString()
    }
}
