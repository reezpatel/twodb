package io.twodb.kit

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Errors that Rust or Android gives never end the app; they go to [wrong]. */
fun CoroutineScope.launchCatching(wrong: (Throwable) -> Unit, work: suspend () -> Unit): Job = launch {
    try { work() } catch (e: CancellationException) { throw e } catch (e: Exception) {
        if (e !is BridgeException) Log.e(LOG, "unexpected", e) else Log.i(LOG, "$e")
        wrong(e)
    }
}

/** Goes on when whoever waits is gone, such as a dialog that closes. */
suspend fun <T> CoroutineScope.finish(work: suspend () -> T): T {
    val done = kotlinx.coroutines.CompletableDeferred<T>()
    launch { try { done.complete(work()) } catch (e: Throwable) { done.completeExceptionally(e) } }
    return done.await()
}
fun copy(context: android.content.Context, text: String) =
    context.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("text", text))
