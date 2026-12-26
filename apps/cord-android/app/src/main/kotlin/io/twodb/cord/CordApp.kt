package io.twodb.cord

import android.app.Application
import android.util.Log
import io.twodb.cord.rust.openCord
import io.twodb.cord.ui.Choices
import io.twodb.kit.*
import io.twodb.kit.rust.RustBridge
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

open class CordApp : Application(), HasKit {
    override val kit by lazy { Kit(this, KitApp("Cord", "twodb-cord://signed-in", ::open)) }
    val notifier by lazy { Notifier(this) }
    /** Neither a provider nor a server has it yet. See the README of android-kit. */
    val push by lazy { Push(this) }
    /** The workspace that is shown. */
    val session = MutableStateFlow<CordSession?>(null)

    /** Tests give something else. */
    protected open suspend fun open(): AppBridge = RustBridge.open(this, "twodb-cord://signed-in", Choices(this).megabytes * 1_000_000L, BuildConfig.DEBUG, ::openCord)

    override fun onCreate() {
        super.onCreate()
        kit.follow(this)
        notifier.channels()
        kit.scope.launch(Dispatchers.IO) { Files(this@CordApp).clean() }
        kit.scope.launch { kit.session.collect(::follow) }
        kit.scope.launch { kit.homes.runningFold(emptySet<String>() to emptySet<String>()) { (_, old), now -> old to now.map { it.id }.toSet() }.collect { (old, now) -> (old - now).forEach(notifier::forget) } }
    }
    private fun follow(s: Session) {
        val old = session.value
        val w = (s as? Session.In)?.workspace
        if (old?.w === w) return
        session.value = w?.let { CordSession(this, kit, it) }?.also { it.start(); it.tell(notifier) }
        old?.end()
        if (w != null) kit.scope.launch { push.connect(w) }
    }

    override suspend fun synced(w: WorkspaceBridge): Unit = quietly { notifier.update(w, session.value?.takeIf { it.w === w }?.looking()) }

    /** Sent and read from the notification. */
    suspend fun answered(home: String, place: Place, number: Long, text: String): Unit = quietly {
        val w = kit.bridge().workspace(home)
        val store = Store(w, kit.scope, kit.awake, kit.onScreen)
        if (text.isNotEmpty()) store.send(place, text)
        store.read(place, number)
        // Android waits for the notification to change after an answer.
        if (text.isNotEmpty()) notifier.answered(home, place)
        notifier.update(w, null)
        // It goes out now, or as soon as there is a network.
        Background.send(this)
    }
    private suspend inline fun quietly(work: () -> Unit) { try { work() } catch (e: BridgeException) { Log.w(LOG, "notifications: $e") } }
}
