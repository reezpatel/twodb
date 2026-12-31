package io.twodb.engage.sms

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.telephony.SmsManager
import android.telephony.SmsMessage
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.content.edit
import io.twodb.engage.*
import io.twodb.engage.sms.SmsStore.Place
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.io.File
import java.io.IOException

/** A SIM in this phone. [number] is empty if the SIM does not know it. */
data class Sim(val sub: Int, val name: String, val number: String, val country: String)

/** How far the messages that were there before are taken over. */
data class SmsState(/** Android lets this app be the one for SMS. */ val role: Boolean = false, val done: Int = 0, val total: Int = 0, val problem: String? = null) { val busy get() = done < total }

/** A message on its way out. It is saved before the phone gets it, and Android tells of each part later, also after the app has ended. */
@Serializable
data class Out(val id: String, val home: String?, val at: Long, val to: List<To>, val parts: Int, val told: String? = null, /** What Engage still has to hear. */ val report: String? = null, val problem: String? = null) {
    @Serializable data class To(val number: String, val row: Long, val sent: Set<Int> = emptySet(), val failed: Set<Int> = emptySet(), val delivered: Set<Int> = emptySet())
    /** sent, delivered, failed, or null as long as something is missing. */
    fun result(): String? = when {
        to.any { it.sent.size + it.failed.size < parts } -> null
        to.any { it.failed.isNotEmpty() } -> "failed"
        to.all { it.delivered.size >= parts } -> "delivered"
        else -> "sent"
    }
}
/** A picture message on its way out. It is persisted before Android gets its private copy. */
@Serializable
data class OutMms(val id: String, val home: String, val at: Long, val to: List<String>, val text: String, val sub: Int, val sent: Boolean = false, val report: String? = null, val problem: String? = null) {
    val file get() = "out-$id-$at"
}
/** An MMS that waits at the phone company. */


@Serializable data class Waiting(val row: Long, val sub: Int, val transaction: String, val location: String, val from: String?, val tries: Int = 0)

/**
 * Between the phone and Engage. Everything goes through the store of the phone first, so nothing depends on a workspace, a network, or this app going on. One thing at a time, so nothing is taken or sent twice.
 */
class SmsWork(private val context: Context, private val bridge: suspend () -> AppBridge) {
    val phone = SmsStore(context)
    private val choices = Choices(context)
    private val kept: SharedPreferences = context.getSharedPreferences("sms", Context.MODE_PRIVATE)
    private val line = Mutex()
    val state = MutableStateFlow(SmsState(role = hasRole(context)))
    /** The workspaces for which the last run of the app is cleared up. */
    private val begun = HashSet<String>()

    /** The workspace that gets the messages, if there is one. */
    suspend fun workspace(): WorkspaceBridge? {
        val id = choices.smsHome ?: return null
        val b = bridge()
        return if (b.homes().any { it.id == id }) b.workspace(id) else null
    }
    fun look() = state.update { it.copy(role = hasRole(context)) }

    //== SIMs
    fun sims(): List<Sim> = try {
        context.getSystemService(SubscriptionManager::class.java)?.activeSubscriptionInfoList.orEmpty().map { s ->
            Sim(s.subscriptionId, s.displayName?.toString()?.ifBlank { null } ?: "SIM ${s.simSlotIndex + 1}", SmsStore.whole(numberOf(s), s.countryIso.orEmpty()), s.countryIso.orEmpty())
        }
    } catch (e: SecurityException) { Log.i(LOG, "SIM: $e"); emptyList() }
    /** Empty if the SIM does not know it. The SMS app may ask for it in the old way; the new way needs one more permission, and without that the SIM is still a SIM. */
    @SuppressLint("MissingPermission")
    private fun numberOf(s: SubscriptionInfo): String {
        fun ask(how: () -> String?) = try { how().orEmpty() } catch (e: SecurityException) { Log.i(LOG, "number: $e"); "" }
        @Suppress("DEPRECATION") return ask { if (Build.VERSION.SDK_INT >= 33) context.getSystemService(SubscriptionManager::class.java).getPhoneNumber(s.subscriptionId) else s.number }
            .ifEmpty { ask { context.getSystemService(TelephonyManager::class.java).createForSubscriptionId(s.subscriptionId).line1Number } }
    }
    private fun country(sub: Int, all: List<Sim>) = (all.firstOrNull { it.sub == sub } ?: all.firstOrNull())?.country?.ifEmpty { null } ?: context.getSystemService(TelephonyManager::class.java)?.let { it.simCountryIso.ifEmpty { it.networkCountryIso } }.orEmpty()
    private fun manager(sub: Int): SmsManager {
        val real = if (sub >= 0) sub else SmsManager.getDefaultSmsSubscriptionId()
        @Suppress("DEPRECATION")
        return if (Build.VERSION.SDK_INT >= 31) context.getSystemService(SmsManager::class.java).let { if (real >= 0) it.createForSubscriptionId(real) else it } else if (real >= 0) SmsManager.getSmsManagerForSubscriptionId(real) else SmsManager.getDefault()
    }

    /** The same after signing out and in again, so nothing is there twice. */
    private fun name(w: WorkspaceBridge) = w.home.run { "$server $workspace $user" }
    private fun lineKey(w: WorkspaceBridge, sub: Int) = "line ${name(w)} $sub"
    private fun lineId(w: WorkspaceBridge, sub: Int): String = lineKey(w, sub).let { k -> kept.getString(k, null) ?: Ids.new().also { kept.edit(commit = true) { putString(k, it) } } }
    /** The SIM of a line, or null if it belongs to another phone. */
    fun simOf(w: WorkspaceBridge, line: String): Int? = kept.all.entries.firstOrNull { it.value == line && it.key.startsWith("line ${name(w)} ") }?.key?.substringAfterLast(' ')?.toIntOrNull()
    /** The lines of the SIMs that are in the phone now. */
    fun linesHere(w: WorkspaceBridge): List<String> = sims().map { lineId(w, it.sub) }

    private inner class Lines(val w: WorkspaceBridge, val space: String?, val sims: List<Sim>, val there: List<SmsLine>) {
        private val ready = HashMap<Int, String>()
        suspend fun of(sub: Int): String {
            // Old messages do not say which SIM it was.
            val real = if (sub >= 0) sub else sims.firstOrNull()?.sub ?: 0
            return ready.getOrPut(real) {
                val id = lineId(w, real)
                val sim = sims.firstOrNull { it.sub == real }
                val old = there.firstOrNull { it.id == id }
                val now = System.currentTimeMillis()
                if (old == null || sim != null && (now - old.seen_at > 60_000 || old.sim != sim.name)) {
                    val row = old?.copy(sim = sim!!.name, number = old.number.ifEmpty { sim.number }, seen_at = now)
                        ?: SmsLine(id, w.home.user, deviceId(), deviceName(context), sim?.name ?: "Earlier SIM", sim?.number.orEmpty(), COLORS[there.size % COLORS.size], if (sim == null) 0 else now)
                    w.call("engage.device.sms.line", buildJsonObject { put("line", row(row)); put("space", space ?: w.selectedSpaces().firstOrNull() ?: w.spaces().firstOrNull()?.first ?: throw BridgeException("engage.no_space", "Create a space first.")) })
                }
                id
            }
        }
    }
    private fun deviceId() = kept.getString("device", null) ?: Ids.new().also { kept.edit(commit = true) { putString("device", it) } }
    private suspend fun lines(w: WorkspaceBridge) = Lines(w, choices.smsSpace, sims(), KitJson.decodeFromJsonElement<Overview>(w.callIn("engage.start", JsonObject(emptyMap()), emptyList())).lines)

    //== Taking over
    private fun long(w: WorkspaceBridge, what: String, or: Long) = kept.getLong("$what ${name(w)}", or)
    /** Everything that is new in the phone goes into Engage. Gives what is there now. */
    suspend fun takeNew(): List<TakenSms> = line.withLock {
        val w = workspace() ?: return@withLock emptyList()
        if (!hasRole(context) || !synced(w)) return@withLock emptyList()
        begin(w)
        takeNew(w)
    }
    /** Before the first sync, nobody knows what is there. */
    private suspend fun synced(w: WorkspaceBridge) = w.states().first().last_sync != null
    private suspend fun takeNew(w: WorkspaceBridge): List<TakenSms> = withContext(Dispatchers.IO) {
        val lines = lines(w)
        // Also a SIM without messages can send.
        lines.sims.forEach { lines.of(it.sub) }
        val out = mutableListOf<TakenSms>()
        for ((what, most, next) in listOf(Triple("sms", 200, phone::smsAfter), Triple("mms", 20, phone::mmsAfter))) {
            while (true) {
                val some = next(long(w, "last $what", 0), most).ifEmpty { break }
                // One to several people is one message in Engage, but several here.
                val own = if (what == "sms") outs().filter { it.home != null }.flatMap { it.to }.map { it.row }.toSet() else emptySet()
                out += take(w, lines, some.filter { it.id !in own })
                kept.edit(commit = true) { putLong("last $what ${name(w)}", some.last().id) }
            }
        }
        if (!w.states().first().unsent) kept.edit { for (what in listOf("sms", "mms")) putLong("safe $what ${name(w)}", long(w, "last $what", 0)) }
        out
    }
    private suspend fun take(w: WorkspaceBridge, lines: Lines, some: List<StoredSms>): List<TakenSms> {
        val out = mutableListOf<TakenSms>()
        for ((sub, all) in some.filter { it.sms.numbers.isNotEmpty() }.groupBy { it.sub }) {
            val id = lines.of(sub)
            val land = country(sub, lines.sims)
            val ready = all.map { it to it.sms.copy(numbers = it.sms.numbers.map { n -> SmsStore.whole(n, land) }, body = cut(it.sms.body)) }
            suspend fun give(those: List<Pair<StoredSms, PhoneSms>>): List<TakenSms?> = KitJson.decodeFromJsonElement(w.call("engage.device.sms.take", buildJsonObject { put("line", id); put("messages", row(those.map { it.second })) }))
            val taken = try { give(ready) } catch (e: BridgeException) {
                // One that Engage does not take must not stop the others. Everything else is tried again later.
                if (!e.code.startsWith("engage.")) throw e
                ready.map { try { give(listOf(it)).firstOrNull() } catch (e: BridgeException) { if (!e.code.startsWith("engage.")) throw e; Log.w(LOG, "a message was not taken: ${e.code}"); null } }
            }
            for ((i, t) in taken.withIndex()) { if (t == null) continue; out += t; all[i].parts.forEachIndexed { n, p -> file(w, t.sms.id, n, p) } }
        }
        return out
    }
    private suspend fun file(w: WorkspaceBridge, sms: String, position: Int, p: StoredPart) {
        val copy = File(context.cacheDir, "mms/${Ids.new()}").apply { parentFile!!.mkdirs() }
        try {
            phone.open(p.id).use { from -> copy.outputStream().use(from::copyTo) }
            if (copy.length() > 0) w.call("engage.device.sms.file", buildJsonObject { put("sms", sms); put("position", position); put("kind", p.kind) }, listOf(FileToSend("", copy.path)))
        } catch (e: IOException) { Log.i(LOG, "part: $e") } catch (e: BridgeException) { if (!e.code.startsWith("engage.") && !e.code.startsWith("file.")) throw e; Log.i(LOG, "part: $e") } finally { copy.delete() }
    }
    /** Longer than any SMS, and what Engage takes. */
    private fun cut(text: String): String { if (text.toByteArray().size <= LONGEST) return text; var s = text.take(LONGEST); while (s.toByteArray().size > LONGEST) s = s.dropLast(maxOf(1, (s.toByteArray().size - LONGEST) / 4)); return if (s.last().isHighSurrogate()) s.dropLast(1) else s }

    /** Once for each run of the app, before anything else. */
    private suspend fun begin(w: WorkspaceBridge) {
        if (w.home.id in begun) return
        val name = name(w)
        val there = KitJson.decodeFromJsonElement<Overview>(w.callIn("engage.start", JsonObject(emptyMap()), emptyList())).lines.map { it.id }
        val known = kept.all.filterKeys { it.startsWith("line $name ") }.values.any { it in there }
        if (!kept.contains("last sms $name") || !known) {
            // The first time, or the server has lost them: what is there now is taken over from the newest to the oldest.
            // What came in the last minutes is new: nobody may have been told of it.
            val soon = System.currentTimeMillis() - 10 * MINUTE
            val (sms, mms) = phone.lastSms(soon) to phone.lastMms(soon)
            kept.edit(commit = true) {
                for ((what, last) in listOf("sms" to sms, "mms" to mms)) { putLong("last $what $name", last); putLong("top $what $name", last); putLong("safe $what $name", last); remove("date $what $name"); remove("id $what $name"); putBoolean("all $what $name", last == 0L) }
                putInt("done $name", 0); putInt("total $name", phone.count(sms, mms)); putString("home $name", w.home.id)
            }
        } else if (kept.getString("home $name", null) != w.home.id) {
            // Signed in again. What the server may not have got is taken once more.
            kept.edit(commit = true) { for (what in listOf("sms", "mms")) putLong("last $what $name", long(w, "safe $what", 0)); putString("home $name", w.home.id) }
        }
        w.call("engage.device.sms.start", JsonObject(emptyMap()))
        begun += w.home.id
        for (o in mmsOuts()) if (o.home == w.home.id && !o.sent && o.report == null) {
            saveMms(o.copy(report = "unsure", problem = "It is not known whether Android sent it. Send again only if it did not arrive."))
        }
        // Those are unsure now. In the phone they were not sent, unless Android still says so.
        for (o in outs()) if (o.home == w.home.id && o.result() == null) for (t in o.to) if (t.sent.size < o.parts) phone.became(t.row, android.provider.Telephony.Sms.MESSAGE_TYPE_FAILED)
        show(w)
    }
    private fun show(w: WorkspaceBridge) { val (done, total) = kept.getInt("done ${name(w)}", 0) to kept.getInt("total ${name(w)}", 0); state.update { it.copy(done = if (finished(w)) total else minOf(done, total), total = total, problem = null) } }
    private fun finished(w: WorkspaceBridge) = listOf("sms", "mms").all { kept.getBoolean("all $it ${name(w)}", false) }

    /** One batch of the old messages. False if all of them are there. */
    suspend fun takeOld(): Boolean = line.withLock {
        val w = workspace() ?: return@withLock false
        if (!hasRole(context) || !synced(w)) return@withLock false
        begin(w)
        if (finished(w)) return@withLock false
        withContext(Dispatchers.IO) {
            val name = name(w)
            val what = if (kept.getBoolean("all sms $name", false)) "mms" else "sms"
            val at = Place(long(w, "date $what", Long.MAX_VALUE), long(w, "id $what", Long.MAX_VALUE))
            val most = if (what == "sms") 300 else 20
            val some = if (what == "sms") phone.smsBefore(at, long(w, "top $what", 0), most) else phone.mmsBefore(at, long(w, "top $what", 0), most)
            if (some.isNotEmpty()) take(w, lines(w), some)
            kept.edit(commit = true) {
                some.lastOrNull()?.let { putLong("date $what $name", it.date); putLong("id $what $name", it.id) }
                if (some.size < most) putBoolean("all $what $name", true)
                putInt("done $name", kept.getInt("done $name", 0) + some.size)
            }
            show(w)
        }
        !finished(w)
    }
    /** All of them, as long as somebody waits for it. */
    suspend fun takeAllOld() { try { while (takeOld()) yield() } catch (e: BridgeException) { Log.w(LOG, "old messages: $e"); state.update { it.copy(problem = e.reason) } } }

    //== Sending
    private fun outs(): List<Out> = kept.all.filterKeys { it.startsWith("out ") }.values.mapNotNull { try { KitJson.decodeFromString<Out>(it as String) } catch (_: IllegalArgumentException) { null } }
    private fun save(o: Out) = kept.edit(commit = true) { putString("out ${o.id}", KitJson.encodeToString(o)) }

    /** Gives the conversation, or null if this message was begun before or there is no workspace. Works without a network. */
    suspend fun send(id: String, lineId: String?, numbers: List<String>, body: String): String? = line.withLock {
        val w = workspace()
        val sub = if (w != null && lineId != null) simOf(w, lineId) else -1
        if (w == null || !synced(w)) {
            need()
            hand(Out(id, null, System.currentTimeMillis(), numbers.map { Out.To(it, 0) }, 0), sub ?: -1, body)
            return@withLock null
        }
        // Of another phone: that one sends it.
        if (sub == null) return@withLock (w.call("engage.sms.send", ask(id, lineId!!, numbers, body)) as? JsonObject)?.let { KitJson.decodeFromJsonElement<Sms>(it).thread_id }
        need()
        begin(w)
        // Before the first message, there may be no line.
        val lines = lines(w)
        val real = if (sub >= 0) sub else SmsManager.getDefaultSmsSubscriptionId().takeIf { s -> lines.sims.any { it.sub == s } } ?: lines.sims.firstOrNull()?.sub ?: -1
        val row = w.call("engage.device.sms.send", ask(id, lines.of(real), numbers, body))
        if (row !is JsonObject) return@withLock null
        val sms = KitJson.decodeFromJsonElement<Sms>(row)
        hand(Out(sms.id, w.home.id, sms.at, sms.number.split(',').map { Out.To(it, 0) }, 0), real, sms.body)
        settle(w)
        sms.thread_id
    }
    private fun need() { if (!hasRole(context)) throw BridgeException("sms.no_role", "Engage is not the app for SMS on this phone, so it cannot send.") }
    private fun ask(id: String, line: String, numbers: List<String>, body: String) = buildJsonObject { put("id", id); put("line", line); put("numbers", js(numbers)); put("body", body) }

    /** Text and pictures, first in the encrypted store and then in the private PDU handed to Android. */
    suspend fun sendMms(id: String, lineId: String, numbers: List<String>, body: String, pictures: List<Uri>): String? = line.withLock {
        val w = workspace() ?: throw BridgeException("sms.no_workspace", "Choose the workspace of this phone first.")
        val sub = simOf(w, lineId) ?: throw BridgeException("sms.mms_here", "Picture messages have to be written on the phone with this SIM.")
        if (!synced(w)) throw BridgeException("engage.not_ready", "Wait for the first sync before sending a picture message.")
        need(); begin(w)
        val real = if (sub >= 0) sub else lines(w).sims.firstOrNull()?.sub ?: -1
        val row = w.call("engage.device.sms.send", ask(id, lineId, numbers, body))
        if (row !is JsonObject) return@withLock null
        val sms = KitJson.decodeFromJsonElement<Sms>(row)
        val copies = pictures.map { Files(context).take(it, MmsSend.LARGEST) }
        try {
            if (copies.any { it.kind !in MmsSend.KINDS }) throw NoFile("MMS supports JPEG, PNG and GIF pictures.")
            if (copies.sumOf { it.size } + body.toByteArray().size > MmsSend.LARGEST) throw NoFile("An MMS can have up to 1 MiB of text and pictures.")
            // The row exists now. A failure after this point is visible and can be retried with the same id.
            copies.forEachIndexed { i, f -> w.call("engage.device.sms.file", buildJsonObject { put("sms", sms.id); put("position", i); put("kind", f.kind) }, listOf(FileToSend("", f.path))) }
            handMms(OutMms(sms.id, w.home.id, sms.at, sms.number.split(','), sms.body, real), copies.map { MmsPart(it.path, it.kind) })
            settle(w)
            sms.thread_id
        } finally { copies.forEach { File(it.path).delete() } }
    }
    /** One queued message, with its attachments fetched into private temporary files. */
    private suspend fun prepared(w: WorkspaceBridge, s: Sms): Triple<OutMms, List<MmsPart>, List<SmsFile>> {
        val page = KitJson.decodeFromJsonElement<SmsPage>(w.call("engage.sms.list", buildJsonObject { put("thread", s.thread_id); put("after", JsonNull); put("count", 200) }))
        val files = page.files.filter { it.sms_id == s.id }
        val copies = files.map { f ->
            val path = File(Files(context).exchange, "part-${Ids.new()}").path
            w.openFile("engage__sms_file", listOf(f.sms_id, f.id), f.file, "original").use { from -> File(path).outputStream().use { to -> var at = 0L; while (true) { val b = from.read(at, 1 shl 20); if (b.isEmpty()) break; to.write(b); at += b.size } } }
            MmsPart(path, f.kind)
        }
        return Triple(OutMms(s.id, w.home.id, s.at, s.number.split(','), s.body, -1), copies, files)
    }

    /** For a failed message whose attachments are already in Engage. */
    suspend fun sendMmsAgain(id: String, old: Sms): String? = line.withLock {
        val w = workspace() ?: throw BridgeException("sms.no_workspace", "Choose the workspace of this phone first.")
        val sub = simOf(w, old.line_id) ?: throw BridgeException("sms.mms_here", "Picture messages have to be sent by the phone with this SIM.")
        val (o, copies, files) = prepared(w, old)
        if (files.isEmpty()) return@withLock sendMms(id, old.line_id, old.number.split(','), old.body, emptyList())
        try {
            val row = w.call("engage.device.sms.send", ask(id, old.line_id, old.number.split(','), old.body))
            if (row !is JsonObject) return@withLock null
            val sms = KitJson.decodeFromJsonElement<Sms>(row)
            copies.forEachIndexed { i, f -> w.call("engage.device.sms.file", buildJsonObject { put("sms", sms.id); put("position", i); put("kind", f.kind) }, listOf(FileToSend("", f.path))) }
            handMms(o.copy(id = sms.id, at = sms.at, sub = sub), copies)
            settle(w)
            sms.thread_id
        } finally { copies.forEach { File(it.path).delete() } }
    }

    /** What was written on the web. Asks the server, and so needs the network, only if something waits. */
    suspend fun sendWaiting() = line.withLock {
        val w = workspace() ?: return@withLock
        if (!hasRole(context) || !synced(w)) return@withLock
        begin(w)
        settle(w)
        val mine = lines(w).let { l -> l.sims.associate { l.of(it.sub) to it.sub } }
        if (mine.isEmpty()) return@withLock
        val all: List<Sms> = KitJson.decodeFromJsonElement(w.call("engage.device.sms.waiting", buildJsonObject { put("lines", js(mine.keys.toList())) }))
        for (s in all) {
            val (mms, parts, files) = prepared(w, s)
            try { if (files.isEmpty()) hand(Out(s.id, w.home.id, s.at, s.number.split(',').map { Out.To(it, 0) }, 0), mine[s.line_id] ?: -1, s.body) else handMms(mms.copy(sub = mine[s.line_id] ?: -1), parts) }
            catch (e: BridgeException) { Log.w(LOG, "MMS attachment: $e"); w.call("engage.device.sms.report", buildJsonObject { put("id", s.id); put("state", "failed"); put("problem", e.reason) }) }
            finally { parts.forEach { File(it.path).delete() } }
        }
        settle(w)
    }
    /** Gives it to the phone. Never twice with the same id and time. */
    private suspend fun hand(new: Out, sub: Int, body: String) = withContext(Dispatchers.IO) {
        if (outs().any { it.id == new.id && (it.at == new.at || new.home == null) }) return@withContext
        val sender = manager(sub)
        // A phone that cannot send at all says so here already. It ends as "not sent" below, and the text is kept.
        val parts = try { sender.divideMessage(body) } catch (e: RuntimeException) { Log.w(LOG, "sms: $e"); arrayListOf(body) }
        var o = new.copy(parts = parts.size, to = new.to.map { it.copy(row = try { phone.sending(it.number, body, new.at, sub) } catch (e: IOException) { Log.w(LOG, "$e"); 0 }) })
        save(o)
        for ((n, t) in o.to.withIndex()) {
            fun each(what: String) = ArrayList(parts.indices.map { i -> PendingIntent.getBroadcast(context, 0, Intent(context, ResultReceiver::class.java).setAction(what).setData(Uri.fromParts("engage-sms", "${o.id}/${o.at}/$n/$i", null)), PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0) })
            try { sender.sendMultipartTextMessage(t.number, null, parts, each(SENT), each(DELIVERED)) } catch (e: RuntimeException) {
                Log.w(LOG, "sms: $e")
                o = change(o.id, o.at) { x -> x.copy(problem = "The phone could not send it.", to = x.to.mapIndexed { i, y -> if (i == n) y.copy(failed = parts.indices.toSet()) else y }) } ?: o
            }
        }
        kept.edit { for (x in outs()) if (x.at < System.currentTimeMillis() - KEEP && x.report == null) remove("out ${x.id}") }
    }
    /** Changes what is known, and says what became of the message as soon as that is clear. */
    @Synchronized
    private fun change(id: String, at: Long, how: (Out) -> Out): Out? {
        val old = outs().firstOrNull { it.id == id && it.at == at } ?: return null
        var new = how(old)
        val r = new.result()
        if (r != null && r != new.told) new = new.copy(told = r, report = r)
        save(new)
        for ((a, b) in old.to.zip(new.to)) {
            if (b.row == 0L || a == b) continue
            val done = b.sent.size + b.failed.size >= new.parts
            if (done && a.sent.size + a.failed.size < new.parts) phone.became(b.row, if (b.failed.isEmpty()) android.provider.Telephony.Sms.MESSAGE_TYPE_SENT else android.provider.Telephony.Sms.MESSAGE_TYPE_FAILED)
            if (b.delivered.size >= new.parts && a.delivered.size < new.parts) phone.delivered(b.row)
        }
        return new
    }
    /** From Android, for one part to one number. */
    suspend fun result(what: String, at: Uri, code: Int, status: Int?) {
        val (id, time, n, part) = at.schemeSpecificPart.split('/').takeIf { it.size == 4 } ?: return
        val (to, i) = (n.toIntOrNull() ?: return) to (part.toIntOrNull() ?: return)
        val o = withContext(Dispatchers.IO) {
            change(id, time.toLongOrNull() ?: 0) { o ->
                val t = o.to.getOrNull(to) ?: return@change o
                val new = when {
                    what == DELIVERED -> if (status == null || status < 0x20) t.copy(delivered = t.delivered + i) else t
                    code == Activity.RESULT_OK -> t.copy(sent = t.sent + i, failed = t.failed - i)
                    else -> t.copy(failed = t.failed + i, sent = t.sent - i)
                }
                o.copy(to = o.to.toMutableList().also { it[to] = new }, problem = if (what == SENT && code != Activity.RESULT_OK) why(code) else o.problem)
            }
        } ?: return
        if (o.report != null) line.withLock { workspace()?.let { settle(it) } }
    }
    /** Tells Engage what became of messages. What it cannot hear now, it hears later. */
    private suspend fun settle(w: WorkspaceBridge) {
        for (o in outs()) {
            val r = o.report ?: continue
            report(w, o.id, r, o.problem, o.home)
        }
        for (o in mmsOuts()) {
            val r = o.report ?: continue
            report(w, o.id, r, o.problem, o.home)
        }
    }
    private suspend fun report(w: WorkspaceBridge, id: String, r: String, problem: String?, home: String?) {
        val o = outs().firstOrNull { it.id == id && it.report == r }
        val m = mmsOuts().firstOrNull { it.id == id && it.report == r }
        if (o == null && m == null) return
        if (home != w.home.id) { if (home == null) o?.let { save(it.copy(report = null)) }; return }
        try { w.call("engage.device.sms.report", buildJsonObject { put("id", id); put("state", r); put("problem", if (r == "failed") problem else null) }) } catch (e: BridgeException) {
            if (!e.code.startsWith("engage.")) { Log.i(LOG, "report: $e"); return }
            Log.w(LOG, "report: $e")
        }
        synchronized(this) {
            outs().firstOrNull { it.id == id && it.report == r }?.let { save(it.copy(report = null)) }
            mmsOuts().firstOrNull { it.id == id && it.report == r }?.let { saveMms(it.copy(report = null)) }
        }
    }

    //== MMS
    private fun mmsOuts(): List<OutMms> = kept.all.filterKeys { it.startsWith("mms out ") }.values.mapNotNull { try { KitJson.decodeFromString<OutMms>(it as String) } catch (_: IllegalArgumentException) { null } }
    private fun saveMms(o: OutMms) = kept.edit(commit = true) { putString("mms out ${o.id}", KitJson.encodeToString(o)) }
    private fun handMms(o: OutMms, parts: List<MmsPart>) {
        if (mmsOuts().any { it.id == o.id && (it.at == o.at || it.report != null) }) return
        val pdu = MmsSend(o.id, o.at, o.to, o.text, parts).pdu()
        val file = File(Files(context).exchange, o.file).apply { parentFile!!.mkdirs(); writeBytes(pdu) }
        // Persisted before Android sees it. A restart marks an unanswered send unsure, never repeats it automatically.
        saveMms(o)
        val uri = Files(context).uriOf(file)
        for (p in listOf("com.android.phone", "com.android.mms.service")) try { context.grantUriPermission(p, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (e: RuntimeException) { Log.i(LOG, "$e") }
        val back = PendingIntent.getBroadcast(context, 0, Intent(context, ResultReceiver::class.java).setAction(MMS_SENT).setData(Uri.fromParts("engage-mms-out", "${o.id}/${o.at}", null)), PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        try { manager(o.sub).sendMultimediaMessage(context, uri, null, null, back) }
        catch (e: RuntimeException) { Log.w(LOG, "mms: $e"); saveMms(o.copy(report = "failed", problem = "The phone could not send it.")) }
    }
    /** One callback for the whole multimedia message, not one for every SMS part. */
    suspend fun mmsResult(at: Uri, code: Int) {
        val (id, time) = at.schemeSpecificPart.split('/').takeIf { it.size == 2 } ?: return
        val o = mmsOuts().firstOrNull { it.id == id && it.at == time.toLongOrNull() } ?: return
        val result = if (code == Activity.RESULT_OK) "sent" else "failed"
        saveMms(o.copy(sent = code == Activity.RESULT_OK, report = result, problem = if (result == "failed") whyMms(code) else null))
        File(Files(context).exchange, o.file).delete()
        line.withLock { workspace()?.let { settle(it) } }
    }

    //== MMS
    private fun waiting(): List<Waiting> = kept.all.filterKeys { it.startsWith("mms ") }.values.mapNotNull { try { KitJson.decodeFromString<Waiting>(it as String) } catch (_: IllegalArgumentException) { null } }
    /** Saves it and asks the phone to fetch it. Null if it is about something else. */
    suspend fun announced(pdu: ByteArray, sub: Int): Waiting? = withContext(Dispatchers.IO) {
        val n = try { Mms1.notice(pdu) } catch (e: Mms1.Broken) { Log.w(LOG, "mms: $e"); null } ?: return@withContext null
        val x = Waiting(phone.announced(n, sub, System.currentTimeMillis()), sub, n.transaction, n.location, n.from)
        kept.edit(commit = true) { putString("mms ${x.row}", KitJson.encodeToString(x)) }
        fetch(x)
        x
    }
    /** Again, for those that could not be fetched, e.g. as there was no connection. */
    suspend fun fetchAgain() = withContext(Dispatchers.IO) { if (hasRole(context)) for (x in waiting()) if (x.tries < TRIES) fetch(x) }
    private fun fetch(x: Waiting) {
        val file = File(context.cacheDir, "mms/in-${x.row}").apply { parentFile!!.mkdirs(); delete(); createNewFile() }
        val uri = Files(context).uriOf(file)
        // The phone app writes into it.
        for (p in listOf("com.android.phone", "com.android.mms.service")) try { context.grantUriPermission(p, uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION) } catch (e: RuntimeException) { Log.i(LOG, "$e") }
        val back = PendingIntent.getBroadcast(context, 0, Intent(context, ResultReceiver::class.java).setAction(FETCHED).setData(Uri.fromParts("engage-mms", "${x.row}", null)), PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        try { manager(x.sub).downloadMultimediaMessage(context, x.location, uri, null, back) } catch (e: RuntimeException) { Log.w(LOG, "mms: $e") }
    }
    /** True if it is in the store of the phone now. */
    suspend fun fetched(row: Long, code: Int): Boolean = withContext(Dispatchers.IO) {
        val x = waiting().firstOrNull { it.row == row } ?: return@withContext false
        val file = File(context.cacheDir, "mms/in-$row")
        val m = try { if (code != Activity.RESULT_OK) null else Mms1.message(file.readBytes()).takeIf { it.refused == null } } catch (e: Mms1.Broken) { Log.w(LOG, "mms: $e"); null } catch (e: IOException) { Log.w(LOG, "mms: $e"); null }
        file.delete()
        if (m == null) { kept.edit(commit = true) { putString("mms $row", KitJson.encodeToString(x.copy(tries = x.tries + 1))) }; return@withContext false }
        phone.fetched(row, m.copy(from = m.from ?: x.from), x.sub, System.currentTimeMillis())
        kept.edit(commit = true) { remove("mms $row") }
        thank(x, m.transaction ?: x.transaction)
        true
    }
    private fun thank(x: Waiting, transaction: String) {
        if (transaction.isEmpty()) return
        try {
            val file = File(context.cacheDir, "mms/out-${x.row}").apply { writeBytes(Mms1.gotIt(transaction)) }
            val uri = Files(context).uriOf(file)
            for (p in listOf("com.android.phone", "com.android.mms.service")) context.grantUriPermission(p, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            manager(x.sub).sendMultimediaMessage(context, uri, null, null, null)
        } catch (e: IOException) { Log.i(LOG, "mms: $e") } catch (e: RuntimeException) { Log.i(LOG, "mms: $e") }
    }

    companion object {
        const val SENT = "sent"
        const val DELIVERED = "delivered"
        const val FETCHED = "fetched"
        const val MMS_SENT = "mms-sent"
        private const val LONGEST = 20_000
        private const val KEEP = 7 * 24 * 3_600_000L
        private const val TRIES = 5
        private val COLORS = listOf("#3f8a5c", "#4f63ad", "#b4791f", "#b14a86")

        fun hasRole(context: Context): Boolean = context.getSystemService(RoleManager::class.java)?.let { it.isRoleAvailable(RoleManager.ROLE_SMS) && it.isRoleHeld(RoleManager.ROLE_SMS) } ?: false
        /** False on a tablet without a phone. */
        fun canHave(context: Context) = context.getSystemService(RoleManager::class.java)?.isRoleAvailable(RoleManager.ROLE_SMS) ?: false
        /** What the phone company says about one part, or null. */
        fun statusOf(pdu: ByteArray?, format: String?): Int? = try { pdu?.let { SmsMessage.createFromPdu(it, format ?: SmsMessage.FORMAT_3GPP)?.status } } catch (e: RuntimeException) { Log.i(LOG, "report: $e"); null }
        fun whyMms(code: Int): String = when (code) {
            SmsManager.MMS_ERROR_IO_ERROR, SmsManager.MMS_ERROR_UNABLE_CONNECT_MMS -> "The phone cannot reach the multimedia-message service."
            SmsManager.MMS_ERROR_RETRY -> "The phone will try the multimedia message again."
            SmsManager.MMS_ERROR_INVALID_SUBSCRIPTION_ID -> "This SIM is no longer available."
            SmsManager.MMS_ERROR_NO_DATA_NETWORK -> "Mobile data is needed to send an MMS."
            else -> "The network did not take the multimedia message."
        }
        fun why(code: Int): String = when (code) {
            SmsManager.RESULT_ERROR_RADIO_OFF, SmsManager.RESULT_ERROR_NO_SERVICE, SmsManager.RESULT_NETWORK_ERROR, SmsManager.RESULT_RADIO_NOT_AVAILABLE -> "The phone has no connection to its network."
            SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "The phone was not allowed to send so many messages."
            SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED, SmsManager.RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED -> "The phone does not send messages to this number."
            SmsManager.RESULT_ERROR_FDN_CHECK_FAILURE -> "The SIM only allows some numbers."
            else -> "The network did not take the message."
        }
    }
}
/** How many SMS a text needs, as the phone company counts. */
fun smsCount(text: String): Int {
    val simple = Regex("""^[\n\r !"#${'$'}%&'()*+,\-./0-9:;<=>?@A-Z_a-z£¥èéùìòÇØøÅåΔΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà^{}\\\[~\]|€]*${'$'}""").matches(text)
    val length = if (simple) text.length + text.count { it in "^{}\\[~]|€" } else text.length
    val (one, part) = if (simple) 160 to 153 else 70 to 67
    return if (length <= one) 1 else (length + part - 1) / part
}
