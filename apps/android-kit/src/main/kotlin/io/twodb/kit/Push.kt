package io.twodb.kit

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject

/**
 * A service that wakes the app, such as Firebase. Its settings come from the server of the workspace, so the same app works with every server.
 */
interface PushProvider {
    /** Gives the address of this phone for [settings]. It may throw whatever it wants: then there is no push, and nothing else happens. */
    suspend fun address(context: Context, settings: JsonObject): String
}
/** Where the settings come from, and who has to know the address. */
interface PushServer {
    /** Null if this server has no push. */
    suspend fun settings(w: WorkspaceBridge): JsonObject?
    suspend fun tell(w: WorkspaceBridge, address: String)
}

/**
 * Whether messages arrive while the app is closed. Until a server offers push, both parts are missing and the state is [State.NotThere]; everything
 * else works the same.
 */
class Push(private val context: Context, private val provider: PushProvider? = null, private val server: PushServer? = null) {
    enum class State { NotThere, On, Failed }
    val state = MutableStateFlow(State.NotThere)

    /** Never fails, whatever the provider does. */
    suspend fun connect(w: WorkspaceBridge) {
        if (provider == null || server == null) return
        state.value = try {
            withTimeout(60_000) {
                val settings = server.settings(w)
                if (settings == null) State.NotThere else { server.tell(w, provider.address(context, settings)); State.On }
            }
        } catch (e: kotlinx.coroutines.TimeoutCancellationException) { Log.i(LOG, "push took too long: $e"); State.Failed
        } catch (e: CancellationException) { throw e
        // Also what a library cannot load.
        } catch (e: Throwable) { Log.w(LOG, "no push: $e"); State.Failed }
    }
    /** From the service of the provider, on any thread. */
    fun arrived() { try { Background.news(context) } catch (e: RuntimeException) { Log.w(LOG, "push: $e") } }
}
