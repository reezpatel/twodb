package io.twodb.engage

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Drains the SMS queue to `POST <console>/apps/engage/sms`. WorkManager gives us the offline story:
 * the job waits for a connected network, retries with exponential backoff, and survives process
 * death and reboots. The server deduplicates on (sender, body, time), so a retry after a lost
 * response can never store a message twice.
 */
object SmsUploader {
    private const val WORK = "engage-sms-upload"
    const val BATCH = 50

    fun enqueue(context: Context) {
        val request = OneTimeWorkRequestBuilder<UploadWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        // APPEND_OR_REPLACE: a message that arrives while a pass is running gets its own pass after it.
        WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(WORK, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }

    class UploadWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
        override fun doWork(): Result {
            val store = SmsStore.get(applicationContext)
            val session = SessionVault.load(applicationContext) ?: return Result.success() // re-enqueued on sign-in
            while (true) {
                val batch = store.pending(BATCH)
                if (batch.isEmpty()) break
                val ids = batch.map { it.id }
                when (val outcome = post(session, batch)) {
                    is Outcome.Sent -> {
                        store.markSent(ids)
                        store.setMeta("lastUploadAt", System.currentTimeMillis().toString())
                        store.setMeta("lastError", "")
                    }
                    is Outcome.Rejected -> { store.markFailed(ids, outcome.reason); store.setMeta("lastError", outcome.reason) }
                    is Outcome.SignedOut -> { store.setMeta("lastError", "Signed out of the Console. Sign in again."); return Result.success() }
                    is Outcome.Retry -> { store.setMeta("lastError", outcome.reason); return Result.retry() }
                }
            }
            store.pruneSent()
            EngageNative.emit("engage-sms-changed")
            return Result.success()
        }

        private fun post(session: Session, batch: List<QueuedSms>): Outcome {
            val body = JSONObject().put(
                "messages",
                JSONArray().also { arr -> batch.forEach { arr.put(JSONObject().put("sender", it.sender).put("body", it.body).put("receivedAt", it.receivedAt).put("sim", it.sim)) } },
            ).toString()
            return try {
                val conn = (URL("${session.base}/apps/engage/sms").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"; connectTimeout = 15_000; readTimeout = 30_000; doOutput = true
                    setRequestProperty("authorization", "Bearer ${session.apiKey}")
                    setRequestProperty("content-type", "application/json")
                }
                conn.outputStream.use { it.write(body.toByteArray()) }
                val code = conn.responseCode
                val text = (if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
                conn.disconnect()
                when {
                    code in 200..299 -> Outcome.Sent
                    code == 401 || code == 403 -> Outcome.SignedOut
                    code == 429 || code >= 500 || code == 408 -> Outcome.Retry("Server error ($code)")
                    else -> Outcome.Rejected(runCatching { JSONObject(text).getJSONObject("error").getString("message") }.getOrNull() ?: "Rejected by the server ($code)")
                }
            } catch (e: java.io.IOException) {
                Outcome.Retry(e.message ?: "Network error")
            }
        }
    }

    private sealed interface Outcome {
        data object Sent : Outcome
        data object SignedOut : Outcome
        data class Rejected(val reason: String) : Outcome
        data class Retry(val reason: String) : Outcome
    }
}
