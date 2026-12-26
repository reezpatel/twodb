package io.twodb.kit

import android.content.Context
import android.util.Log
import androidx.core.content.edit
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** All work without somebody looking. Nothing here is repeated, unless the user has switched [often] on. */
object Background {
    private const val SEND = "twodb-send"
    private const val NEWS = "twodb-news"
    private const val OFTEN = "twodb-often"
    private const val MINUTE = 60_000L
    private val connected = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    private fun once(wait: Long = 0) = OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(connected)
        .setInitialDelay(wait, TimeUnit.MILLISECONDS).setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()

    /** Something waits to be sent. It goes out at once, or as soon as there is a network. */
    fun send(context: Context) { WorkManager.getInstance(context).enqueueUniqueWork(SEND, ExistingWorkPolicy.REPLACE, once()) }

    /** Something has arrived, as push says. One sync for all that comes in the same minute. */
    fun news(context: Context, now: Long = System.currentTimeMillis()) {
        val kept = context.getSharedPreferences("twodb-kit", Context.MODE_PRIVATE)
        val wait = waitFor(kept.getLong("news", 0), now)
        kept.edit { putLong("news", now + wait) }
        WorkManager.getInstance(context).enqueueUniqueWork(NEWS, ExistingWorkPolicy.KEEP, once(wait))
    }
    /** At most one a minute. The clock of a phone can go back. */
    internal fun waitFor(last: Long, now: Long) = (last + MINUTE - now).coerceIn(0, MINUTE).let { if (last > now + MINUTE) 0 else it }

    /** Looks every 15 minutes, which is the most often that Android allows. Only for phones without push, and only if the user wants it. */
    fun often(context: Context, on: Boolean) {
        val all = WorkManager.getInstance(context)
        if (!on) { all.cancelUniqueWork(OFTEN); return }
        val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build()
        all.enqueueUniquePeriodicWork(OFTEN, ExistingPeriodicWorkPolicy.KEEP, PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).setConstraints(constraints).build())
    }
}

/** Syncs all workspaces once and shows what is new. */
class SyncWorker(context: Context, p: WorkerParameters) : CoroutineWorker(context, p) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? HasKit ?: return Result.failure()
        return try {
            val b = app.kit.bridge()
            val all = b.homes()
            // Android gives 10 minutes for everything.
            val done = all.map { h ->
                val w = b.workspace(h.id)
                val done = w.syncFor(LONGEST / all.size)
                app.synced(w)
                done
            }
            if (done.all { it } || runAttemptCount >= TRIES) Result.success() else Result.retry()
        } catch (e: BridgeException) {
            Log.i(LOG, "sync in the background: $e")
            if (runAttemptCount >= TRIES) Result.failure() else Result.retry()
        }
    }
    private companion object {
        const val LONGEST = 5 * 60_000L
        /** Then it waits until the app is opened, or something else wakes it. */
        const val TRIES = 8
    }
}
