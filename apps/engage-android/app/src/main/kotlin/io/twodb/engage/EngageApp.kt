package io.twodb.engage

import android.app.Application
import android.util.Log
import io.twodb.engage.contacts.Phonebook
import io.twodb.engage.rust.openEngage
import io.twodb.engage.sms.SmsWork
import io.twodb.kit.*
import io.twodb.kit.rust.RustBridge
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

open class EngageApp : Application(), HasKit {
    override val kit by lazy { Kit(this, KitApp("Engage", LINK, ::open)) }
    val notifier by lazy { Notifier(this) }
    val reminders by lazy { Reminders(this, notifier) }
    val sms by lazy { SmsWork(this) { kit.bridge() } }
    val phonebook by lazy { Phonebook(this) { kit.bridge() } }
    /** Neither a provider nor a server has it yet. See the README of android-kit. */
    val push by lazy { Push(this) }
    /** The workspace that is shown. */
    val session = MutableStateFlow<EngageSession?>(null)

    /** Tests give something else. */
    protected open suspend fun open(): AppBridge = RustBridge.open(this, LINK, Choices(this).megabytes * 1_000_000L, BuildConfig.DEBUG, ::openEngage)

    override fun onCreate() {
        super.onCreate()
        kit.follow(this)
        notifier.channels()
        kit.scope.launch(Dispatchers.IO) { Files(this@EngageApp).clean() }
        kit.scope.launch { kit.session.collect(::follow) }
        kit.scope.launch { kit.homes.runningFold(emptySet<String>() to emptySet<String>()) { (_, old), now -> old to now.map { it.id }.toSet() }.collect { (old, now) -> (old - now).forEach { gone(it) } } }
        // The settings of the phone may have changed while the app was not seen.
        kit.scope.launch { kit.onScreen.collectLatest { if (it) { kit.session.first { s -> s is Session.In || s is Session.SignedOut }; quietly { seen() } } } }
    }
    private suspend fun seen() {
        sms.look()
        phonebook.clean(kit.bridge().homes().map { it.id })
        reminders.due()
        smsTaken()
        sms.sendWaiting()
        // The old messages, as long as somebody looks. Later, a few with each sync.
        sms.takeAllOld()
    }
    /** This workspace gets the messages of this phone from now on. */
    fun useSms(c: EngageSession, space: String?) {
        Choices(this).run { smsHome = c.w.home.id; smsSpace = space }
        sms.look()
        kit.scope.launch { quietly { smsTaken(); sms.takeAllOld() } }
    }
    private suspend fun gone(home: String) {
        notifier.forget(home)
        reminders.forget(home)
        val c = Choices(this)
        if (c.smsHome == home) { c.smsHome = null; c.smsSpace = null }
        quietly { phonebook.switchOff(home) }
    }
    private fun follow(s: Session) {
        val old = session.value
        val w = (s as? Session.In)?.workspace
        if (old?.w === w) return
        session.value = w?.let { EngageSession(this, kit, it) }?.also { it.start(); tell(it) }
        old?.end()
        if (w != null) kit.scope.launch { push.connect(w) }
    }
    /** Keeps the phone as the workspace is, while it is open. */
    @OptIn(FlowPreview::class)
    private fun tell(c: EngageSession) {
        fun each(what: Flow<Any?>, wait: Long, work: suspend () -> Unit) = c.scope.launch { what.debounce(wait).collect { quietly { work() } } }
        val s = c.store
        each(combine(s.version(Area.Mail), s.version(Area.Sms), c.nav.stack, kit.onScreen) { a, b, x, on -> listOf(a, b, x.last(), on) }, 300) { notifier.update(c.w, looking(c), kit.onScreen.value && (c.nav.now as? Route.Mail)?.let { it.view == "inbox" && it.label == null } == true) }
        each(combine(s.version(Area.Calendar), s.version(Area.Settings)) { a, b -> a to b }, 500) { reminders.refresh(c.w) }
        each(s.version(Area.Sms), 300) { if (Choices(this).smsHome == c.w.home.id) sms.sendWaiting() }
        each(s.version(Area.Contacts), 2000) { phonebook.sync(c.w.home.id) }
        // What waited for the first sync.
        c.scope.launch { s.sync.first { it.last_sync != null }; quietly { smsTaken(); reminders.refresh(c.w); if (kit.onScreen.value) sms.takeAllOld() } }
    }
    private fun looking(c: EngageSession): String? = if (!kit.onScreen.value) null else when (val r = c.nav.now) { is Route.Conversation -> r.id; is Route.SmsTalk -> r.id; else -> null }

    override suspend fun synced(w: WorkspaceBridge) {
        quietly { notifier.update(w, session.value?.takeIf { it.w === w }?.let(::looking)) }
        quietly { reminders.refresh(w) }
        quietly { phonebook.sync(w.home.id) }
        if (Choices(this).smsHome != w.home.id) return
        quietly { smsTaken(); sms.fetchAgain(); sms.sendWaiting() }
        quietly { for (i in 0 until 20) if (!sms.takeOld()) break }
    }

    //== SMS
    /** Something came in and is in the store of the phone. [number] is null for an MMS. */
    suspend fun smsCame(number: String?, body: String, at: Long) {
        val taken = try { smsTaken() } catch (e: BridgeException) { Log.w(LOG, "not taken: $e"); null }
        // Without a workspace, or if something is wrong with it, the user still has to know.
        if (taken == null || number != null && taken.none { it.sms.direction == "in" && it.sms.body == body.take(it.sms.body.length) }) {
            val from = number ?: return
            if (sms.workspace().let { it == null || taken == null || it.states().first().last_sync == null }) notifier.sms(null, null, from, Names(this, null).of(from) ?: from, body, at, null, canAnswer(listOf(from)))
        }
        Background.send(this)
    }
    /** Takes what is new and tells of it. */
    private suspend fun smsTaken(): List<TakenSms> {
        val new = sms.takeNew()
        val w = (if (new.isEmpty()) null else sms.workspace()) ?: return new
        val look = session.value?.takeIf { it.w === w }?.let(::looking)
        val names = Names(this, w)
        for (t in new) {
            val s = t.sms
            if (s.direction != "in" || !t.unread || t.muted || t.place != "inbox" || s.thread_id == look || s.at < System.currentTimeMillis() - DAY) continue
            notifier.sms(w.home.id, s.thread_id, s.number, names.of(s.number) ?: s.number, s.body, s.at, s.code, canAnswer(listOf(s.number)), s.line_id)
        }
        return new
    }
    /** Read in the notification or on the screen. */
    suspend fun readSms(home: String, thread: String, numbers: List<String>) {
        kit.bridge().workspace(home).call("engage.sms.change", kotlinx.serialization.json.buildJsonObject { put("ids", js(listOf(thread))); put("place", js(null as String?)); put("read", js(true)); put("starred", js(null as Boolean?)); put("muted", js(null as Boolean?)) })
        if (Choices(this).smsHome == home && SmsWork.hasRole(this)) withContext(Dispatchers.IO) { sms.phone.read(numbers, System.currentTimeMillis()) }
    }

    private suspend inline fun quietly(crossinline work: suspend () -> Unit) { try { work() } catch (e: BridgeException) { Log.w(LOG, "$e") } catch (e: java.io.IOException) { Log.w(LOG, "$e") } catch (e: SecurityException) { Log.w(LOG, "$e") } }
    companion object { const val LINK = "twodb-engage://signed-in" }
}
