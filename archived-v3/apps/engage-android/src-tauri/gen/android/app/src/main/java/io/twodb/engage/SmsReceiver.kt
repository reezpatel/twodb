package io.twodb.engage

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import android.util.Log
import java.time.Instant

/**
 * Registered in the manifest, so Android starts the process for every incoming SMS even when the app
 * is closed. Order matters: persist first (the message is now safe), then schedule the upload, then
 * notify. Nothing here touches the WebView or the network.
 */
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (parts.isEmpty()) return
        val slot = intent.getIntExtra("slot", -1)
        val sim = if (slot >= 0) (slot + 1).toString() else ""
        val store = SmsStore.get(context)
        // A long SMS arrives as several PDUs from one sender; they are one message.
        parts.groupBy { it.originatingAddress ?: "unknown" }.forEach { (sender, pdus) ->
            val body = pdus.joinToString("") { it.messageBody ?: "" }
            if (body.isEmpty()) return@forEach
            val receivedAt = Instant.ofEpochMilli(pdus.first().timestampMillis.takeIf { it > 0 } ?: System.currentTimeMillis()).toString()
            val id = runCatching { store.insert(sender, body, receivedAt, sim) }.onFailure { Log.e("EngageSms", "queue insert failed", it) }.getOrNull() ?: return@forEach
            Notifier.show(context, id, sender, body)
        }
        SmsUploader.enqueue(context)
        EngageNative.emit("engage-sms-changed")
    }
}
