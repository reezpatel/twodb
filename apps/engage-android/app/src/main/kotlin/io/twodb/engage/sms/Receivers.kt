package io.twodb.engage.sms

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.IBinder
import android.provider.Telephony
import android.telephony.SmsMessage
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import android.util.Log
import io.twodb.engage.EngageApp
import io.twodb.kit.*
import kotlinx.coroutines.*
import java.io.IOException

private fun subOf(i: Intent) = i.getIntExtra("subscription", i.getIntExtra(SubscriptionManager.EXTRA_SUBSCRIPTION_INDEX, -1))

/** Work that goes on after the receiver has returned. Android gives about ten seconds, so the most important part is always first. */
internal fun BroadcastReceiver.work(context: Context, what: suspend CoroutineScope.(EngageApp) -> Unit) {
    val app = context.applicationContext as EngageApp
    val pending = goAsync()
    app.kit.scope.launch(Dispatchers.IO) {
        try { what(app) } catch (e: CancellationException) { throw e } catch (e: BridgeException) { Log.w(LOG, "$e") } catch (e: IOException) { Log.e(LOG, "$e") } catch (e: RuntimeException) { Log.e(LOG, "unexpected", e) } finally { pending.finish() }
    }
}

/** A new SMS. Only Android can send this. */
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_DELIVER_ACTION) return
        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent)?.filterNotNull().orEmpty()
        val first = parts.firstOrNull() ?: return
        // Something for the phone itself, not for people.
        if (first.messageClass == SmsMessage.MessageClass.CLASS_0 && parts.all { it.displayMessageBody.isNullOrEmpty() }) return
        val number = first.displayOriginatingAddress.orEmpty().ifBlank { "Unknown" }
        val body = parts.joinToString("") { it.displayMessageBody.orEmpty() }.replace('\u000C', '\n')
        val now = System.currentTimeMillis()
        work(context) { app ->
            // Into the store of the phone, before anything that could fail.
            if (app.sms.phone.received(number, body, first.timestampMillis, subOf(intent), now) != null) app.smsCame(number, body, now)
        }
    }
}

/** An MMS waits at the phone company. */
class MmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.WAP_PUSH_DELIVER_ACTION) return
        val pdu = intent.getByteArrayExtra("data") ?: return
        work(context) { app -> app.sms.announced(pdu, subOf(intent)) }
    }
}

/** What became of a message, for each part of it. Only for the intents that this app gave to Android. */
class ResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val (code, data) = resultCode to (intent.data ?: return)
        when (intent.action) {
            SmsWork.SENT, SmsWork.DELIVERED -> {
                val status = if (intent.action == SmsWork.DELIVERED) SmsWork.statusOf(intent.getByteArrayExtra("pdu"), intent.getStringExtra("format")) else null
                work(context) { app -> app.sms.result(intent.action!!, data, code, status); Background.send(app) }
            }
            SmsWork.MMS_SENT -> work(context) { app -> app.sms.mmsResult(data, code); Background.send(app) }
            SmsWork.FETCHED -> work(context) { app -> if (app.sms.fetched(data.schemeSpecificPart.toLongOrNull() ?: 0, code)) app.smsCame(null, "", System.currentTimeMillis()) else app.notifier.mmsWaits() }
        }
    }
}

/** "Answer the call with a message", from the phone app. Only Android may start it. */
class AnswerService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val numbers = numbersOf(intent?.data)
        val text = intent?.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        if (intent?.action != TelephonyManager.ACTION_RESPOND_VIA_MESSAGE || numbers.isEmpty() || text.isEmpty()) { stopSelf(startId); return START_NOT_STICKY }
        val app = applicationContext as EngageApp
        val id = Ids.new()
        app.kit.scope.launch(Dispatchers.IO) {
            try { app.sms.send(id, null, numbers, text); Background.send(app) } catch (e: BridgeException) { Log.w(LOG, "$e"); app.notifier.notSent(numbers.joinToString(", "), e.reason) } catch (e: RuntimeException) { Log.e(LOG, "unexpected", e) } finally { stopSelf(startId) }
        }
        // Never once more by itself, as it may have been sent.
        return START_NOT_STICKY
    }
}
/** Of `smsto:+49170..;+49171..?body=..`, also `sms:`, `mms:` and `mmsto:`. */
fun numbersOf(link: Uri?): List<String> = if (link?.scheme?.lowercase() !in setOf("sms", "smsto", "mms", "mmsto")) emptyList() else
    link!!.schemeSpecificPart.substringBefore('?').trimStart('/').split(',', ';').map { n -> n.filter { it.isDigit() || it in "+*#" } }.filter { it.isNotEmpty() }.distinct().take(100)
