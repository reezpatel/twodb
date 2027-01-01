package io.twodb.kit

import android.annotation.SuppressLint
import android.app.Application
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.content.edit
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

const val LOG = "twodb"

/** What differs between the apps. */
data class KitApp(
    /** Such as `Cord`. */
    val name: String,
    /** Such as `twodb-cord://signed-in`. */
    val link: String,
    /** Opens the Rust library. Called once, and again if it did not work. */
    val open: suspend () -> AppBridge,
)
/** The `Application` of an app, so that background work finds it. */
interface HasKit {
    val kit: Kit
    /** After a sync in the background: show what is new. */
    suspend fun synced(w: WorkspaceBridge)
}
val Context.kit: Kit get() = (applicationContext as HasKit).kit

/** Which workspace is shown. */
sealed interface Session {
    data object Opening : Session
    /** Nothing can be shown, e.g. because the keys cannot be read. */
    data class Failed(val why: String) : Session
    data object SignedOut : Session
    data class In(val workspace: WorkspaceBridge) : Session
}

/** Signing in and out, the workspaces, and whether somebody looks at the app. One for the process. */
class Kit(
    private val context: Context, val app: KitApp,
    val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
    private val closeAfter: Long = 30_000,
) {
    private val kept = context.getSharedPreferences("twodb-kit", Context.MODE_PRIVATE)
    private val opening = Mutex()
    private var opened: AppBridge? = null

    val session = MutableStateFlow<Session>(Session.Opening)
    val homes = MutableStateFlow<List<Home>>(emptyList())
    /** By the id of the workspace here. Known from before, also without a network. */
    val names = MutableStateFlow<Map<String, String>>(emptyMap())
    /** Workspaces that disappeared without the user asking for it. The user has to be told. */
    val removed = MutableStateFlow<List<Pair<Removed, String>>>(emptyList())
    /** Whether the user sees the app. */
    val onScreen = MutableStateFlow(false)
    /** The same, but it stays true for 30 seconds after leaving. Connections stay open as long. */
    val awake: StateFlow<Boolean> get() = awakeNow
    private val awakeNow = MutableStateFlow(false)
    /** Grows with each network that comes while the app is seen. */
    val networks = MutableStateFlow(0)
    /** Grows with each time that somebody has signed in. */
    val arrivals = MutableStateFlow(0)
    /** What the last try to sign in brought. */
    val signIn = MutableStateFlow<SignInState>(SignInState.Ready)

    /** The Rust library. Opened at the first use, and only once. */
    suspend fun bridge(): AppBridge = opening.withLock {
        opened ?: app.open().also {
            opened = it
            it.setInFront(onScreen.value)
            scope.launch { waitForRemoved(it) }
        }
    }

    /** Shows the workspace that was open last. */
    suspend fun start() {
        if (session.value is Session.In) return
        session.value = Session.Opening
        try {
            refresh()
            val last = kept.getString("home", null)
            show(homes.value.firstOrNull { it.id == last } ?: homes.value.firstOrNull())
        } catch (e: Exception) { failed(e) }
    }
    private fun failed(e: Exception) {
        if (e is CancellationException) throw e
        Log.w(LOG, "cannot open: $e")
        session.value = Session.Failed(e.words)
    }
    private suspend fun refresh() {
        homes.value = bridge().homes()
        names.value = homes.value.associate { h -> h.id to (kept.getString("name ${h.id}", null) ?: h.server.substringAfter("://")) }
    }
    private suspend fun show(h: Home?) {
        if (h == null) { session.value = Session.SignedOut; return }
        val w = bridge().workspace(h.id)
        kept.edit { putString("home", h.id) }
        session.value = Session.In(w)
        // The name comes with the first sync, and can change.
        scope.launch {
            try { w.states().first { it.last_sync != null }; learnName(w) } catch (e: BridgeException) { Log.i(LOG, "no name yet: $e") }
        }
    }
    private suspend fun learnName(w: WorkspaceBridge) {
        val name = w.name().ifEmpty { return }
        kept.edit { putString("name ${w.home.id}", name) }
        if (homes.value.any { it.id == w.home.id }) names.update { it + (w.home.id to name) }
    }
    suspend fun choose(home: String) {
        try { show(bridge().homes().firstOrNull { it.id == home }) } catch (e: Exception) { failed(e) }
    }

    private suspend fun waitForRemoved(b: AppBridge) {
        while (true) {
            val r = try { b.nextRemoved() } catch (e: BridgeException) { Log.w(LOG, "removed: $e"); return }
            val name = names.value[r.home.id] ?: r.home.server
            removed.update { it + (r to name) }
            gone(r.home.id)
        }
    }
    private suspend fun gone(home: String) {
        kept.edit { remove("name $home") }
        try {
            val shown = (session.value as? Session.In)?.workspace?.home?.id
            refresh()
            if (shown == home || shown == null) show(homes.value.firstOrNull())
        } catch (e: Exception) { failed(e) }
    }

    /** `workspace.unsent` if something would be lost: ask first. False if the server could not be told. */
    suspend fun signOut(home: String, loseUnsent: Boolean): Boolean {
        val told = bridge().signOut(home, loseUnsent)
        gone(home)
        return told
    }

    //== Signing in
    /** Gives the page for the browser, or null if it does not work; then [signIn] says why. */
    suspend fun startSignIn(server: String): String? {
        signIn.value = SignInState.Busy
        return try {
            bridge().startSignIn(server.trim(), deviceName(context)).also {
                kept.edit { putString("server", server.trim()) }
                signIn.value = SignInState.InBrowser
            }
        } catch (e: Exception) { signInFailed(e); null }
    }
    val lastServer: String get() = kept.getString("server", null).orEmpty()
    private fun signInFailed(e: Exception) {
        if (e is CancellationException) throw e
        Log.i(LOG, "sign-in: $e")
        signIn.value = SignInState.Failed(e.words)
    }
    fun isReturn(link: Uri) = app.link == "${link.scheme}://${link.authority}${link.path.orEmpty().trimEnd('/')}"
    /** The browser has come back. */
    suspend fun finishSignIn(link: Uri) {
        signIn.value = SignInState.Busy
        try { arrived(bridge().finishSignIn(link.toString()).let { it.open ?: it.homes.firstOrNull() }) } catch (e: Exception) { signInFailed(e) }
    }
    private suspend fun arrived(home: String?) {
        refresh()
        show(homes.value.firstOrNull { it.id == home } ?: homes.value.firstOrNull())
        signIn.value = SignInState.Ready
        arrivals.update { it + 1 }
    }
    /** Shows a code and waits until somebody has allowed it on another device. Ends when it is cancelled. */
    suspend fun signInWithCode(server: String) {
        signIn.value = SignInState.Busy
        try {
            val p = bridge().startPairing(server.trim(), deviceName(context))
            kept.edit { putString("server", server.trim()) }
            signIn.value = SignInState.Code(p.code)
            while (true) {
                delay(3000)
                val home = try { p.look() } catch (e: BridgeException) { if (e.offline) null else throw e } ?: continue
                return arrived(home)
            }
        } catch (e: Exception) { signInFailed(e) }
    }
    /** Starts a pairing request to be approved immediately by TwoDB Hub on this phone. */
    suspend fun startHubPairing(server: String): Pairing? {
        signIn.value = SignInState.Busy
        return try {
            bridge().startPairing(server.trim(), "${app.name} on ${deviceName(context)}").also {
                kept.edit { putString("server", server.trim()) }
            }
        } catch (e: Exception) {
            signInFailed(e)
            null
        }
    }
    /** Completes a pairing request right after TwoDB Hub approved it. */
    suspend fun finishHubPairing(pairing: Pairing) {
        signIn.value = SignInState.Busy
        try {
            repeat(10) { attempt ->
                if (attempt > 0) delay(500)
                val home = try { pairing.look() } catch (e: BridgeException) { if (e.offline) null else throw e }
                if (home != null) return arrived(home)
            }
            signIn.value = SignInState.Failed("TwoDB Hub did not finish approving the sign-in.")
        } catch (e: Exception) {
            signInFailed(e)
        }
    }
    fun stopSignIn() { signIn.value = SignInState.Ready }

    //== On the screen
    private var closing: Job? = null
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { networks.update { it + 1 }; scope.launch { opened?.networkChanged() } }
    }
    private val connections get() = context.getSystemService(ConnectivityManager::class.java)

    /** Follows whether the app is seen. Call it once, in `Application.onCreate`. */
    fun follow(application: Application) {
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) = seen()
            override fun onStop(owner: LifecycleOwner) = left()
        })
        application.registerComponentCallbacks(object : ComponentCallbacks2 {
            // Soon the phone stops the process without ending it. The timer would not run then, and the connection would stay open and wake the radio.
            override fun onTrimMemory(level: Int) { if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND && !onScreen.value) sleep() }
            override fun onConfigurationChanged(newConfig: Configuration) {}
            @Deprecated("Deprecated in Java") override fun onLowMemory() {}
        })
    }
    @SuppressLint("MissingPermission") // It is in the manifest of the kit.
    fun seen() {
        closing?.cancel()
        if (onScreen.value) return
        onScreen.value = true
        awakeNow.value = true
        scope.launch { opened?.setInFront(true) }
        // Only while somebody looks. Later, WorkManager knows when there is a network.
        try { connections.registerDefaultNetworkCallback(network) } catch (e: RuntimeException) { Log.w(LOG, "no news of the network: $e") }
    }
    fun left() {
        if (!onScreen.value) return
        onScreen.value = false
        try { connections.unregisterNetworkCallback(network) } catch (e: IllegalArgumentException) { Log.i(LOG, "it was not registered: $e") }
        scope.launch {
            opened?.setInFront(false)
            sendLater()
        }
        closing = scope.launch { delay(closeAfter); sleep() }
    }
    private fun sleep() { awakeNow.value = false }
    /** What was not sent when the app was left goes out as soon as there is a network, also if the phone ends the app. */
    private suspend fun sendLater() {
        val b = opened ?: return
        for (h in homes.value) {
            val s = try { b.workspace(h.id).states().first() } catch (e: BridgeException) { Log.i(LOG, "$e"); continue }
            if (s.unsent || s.files_waiting > 0) return Background.send(context)
        }
    }
}

sealed interface SignInState {
    data object Ready : SignInState
    data object Busy : SignInState
    data object InBrowser : SignInState
    data class Code(val code: String) : SignInState
    data class Failed(val why: String) : SignInState
}

/** As the user sees it in the list of devices. */
fun deviceName(context: Context): String {
    val given = android.provider.Settings.Global.getString(context.contentResolver, android.provider.Settings.Global.DEVICE_NAME)
    return (given?.ifBlank { null } ?: if (Build.MODEL.startsWith(Build.MANUFACTURER, ignoreCase = true)) Build.MODEL else "${Build.MANUFACTURER} ${Build.MODEL}").take(100)
}
