package io.twodb.hub

import android.content.Context
import android.util.Log
import androidx.core.content.edit
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonPrimitive

@Serializable
data class KernelMe(
    val user: String,
    val name: String,
    val super_admin: Boolean = false,
    val workspace: String,
    val workspace_name: String,
    val is_owner: Boolean = false,
)

data class ReleasesUiState(
    val entries: List<AppEntry> = emptyList(),
    val loading: Boolean = false,
    val fetchedAt: Long = 0L,
    val error: String? = null,
)

/** Settings and preferences for TwoDB Hub. */
class HubSettings(private val context: Context) {
    private val prefs = context.getSharedPreferences("hub-settings", Context.MODE_PRIVATE)
    private val secrets by lazy { KeystoreSecrets(context) }

    var repo: String
        get() = prefs.getString("repo", ReleasesClient.DEFAULT_REPO).orEmpty().ifBlank { ReleasesClient.DEFAULT_REPO }
        set(value) = prefs.edit { putString("repo", value.trim().ifBlank { ReleasesClient.DEFAULT_REPO }) }

    fun githubToken(): String? = try { secrets.get(TOKEN_KEY) } catch (_: Exception) { null }

    fun setGithubToken(token: String?) {
        try {
            if (token.isNullOrBlank()) secrets.delete(TOKEN_KEY) else secrets.set(TOKEN_KEY, token.trim())
        } catch (e: Exception) {
            Log.w(LOG, "cannot save github token: $e")
        }
    }

    companion object {
        private const val TOKEN_KEY = "hub.github_token"
    }
}

/** Central state for TwoDB Hub: account metadata, pairing approvals, releases catalog, and APK installer. */
class HubStore(private val context: Context, val kit: Kit) {
    val scope = kit.scope
    val settings = HubSettings(context)
    val releasesClient = ReleasesClient(context)
    val installer = ApkInstaller(context, scope)

    val profiles = MutableStateFlow<Map<String, KernelMe>>(emptyMap())
    val syncState = MutableStateFlow(SyncState())
    val releases = MutableStateFlow(ReleasesUiState())
    val installed = MutableStateFlow<Map<String, InstalledPackage>>(emptyMap())
    val messages = MutableSharedFlow<String>(extraBufferCapacity = 8)

    private var rawReleases: List<ApkRelease> = emptyList()
    private var syncJob: Job? = null

    fun say(text: String) {
        messages.tryEmit(text)
    }

    fun start() {
        // Pre-populate default server `app.twodb.io` if the user has never signed in before.
        val kitPrefs = context.getSharedPreferences("twodb-kit", Context.MODE_PRIVATE)
        if (kitPrefs.getString("server", null).isNullOrBlank()) {
            kitPrefs.edit { putString("server", DEFAULT_SERVER) }
        }

        // Load cached releases immediately so UI is instant.
        releasesClient.loadCache(settings.repo)?.let { cached ->
            rawReleases = cached.releases
            rebuildCatalog(loading = false, fetchedAt = cached.fetchedAt, error = null)
        }
        refreshInstalled()

        scope.launch {
            kit.session.collect { s ->
                syncJob?.cancel()
                val w = (s as? Session.In)?.workspace
                if (w != null) {
                    syncJob = scope.launch { w.states().collect { syncState.value = it } }
                    loadProfile(w)
                } else {
                    syncState.value = SyncState()
                }
                publishSharedAccounts()
            }
        }
        scope.launch {
            kit.homes.collect { homes ->
                homes.forEach { h ->
                    if (h.id !in profiles.value) {
                        scope.launch {
                            try { loadProfile(kit.bridge().workspace(h.id)) } catch (_: Exception) {}
                        }
                    }
                }
                publishSharedAccounts()
            }
        }
        scope.launch {
            kit.names.collect { publishSharedAccounts() }
        }
        scope.launch { refreshReleases(force = false) }
    }

    private suspend fun loadProfile(w: WorkspaceBridge) {
        try {
            val raw = w.call("kernel.me", JsonObject(emptyMap()))
            val me = KitJson.decodeFromJsonElement<KernelMe>(raw)
            profiles.update { it + (w.home.id to me) }
            publishSharedAccounts()
        } catch (e: Exception) {
            Log.i(LOG, "kernel.me for ${w.home.id}: $e")
        }
    }

    fun publishSharedAccounts() {
        val activeId = (kit.session.value as? Session.In)?.workspace?.home?.id
        val names = kit.names.value
        val knownProfiles = profiles.value
        val shared = kit.homes.value.map { h ->
            val me = knownProfiles[h.id]
            SharedAccountMeta(
                id = h.id,
                server = h.server,
                user = h.user,
                userName = me?.name?.ifBlank { null } ?: "TwoDB User",
                workspace = h.workspace,
                workspaceName = me?.workspace_name?.ifBlank { null } ?: names[h.id] ?: h.server.substringAfter("://"),
                active = h.id == activeId,
            )
        }
        SharedAccountsStore.save(context, shared)
    }

    fun refreshInstalled() {
        val pkgs = LinkedHashSet<String>().apply {
            Catalog.KNOWN.forEach { add(it.packageName) }
            rawReleases.forEach { add(Catalog.describe(it.slug).packageName) }
        }
        installed.value = Catalog.scanInstalled(context, pkgs)
        rebuildCatalog(
            loading = releases.value.loading,
            fetchedAt = releases.value.fetchedAt,
            error = releases.value.error,
        )
    }

    suspend fun refreshReleases(force: Boolean = true) {
        releases.update { it.copy(loading = true, error = null) }
        val result = releasesClient.fetch(settings.repo, settings.githubToken(), force)
        rawReleases = result.releases
        refreshInstalled()
        rebuildCatalog(loading = false, fetchedAt = result.fetchedAt, error = result.error)
    }

    private fun rebuildCatalog(loading: Boolean, fetchedAt: Long, error: String?) {
        val entries = ReleasesClient.buildCatalog(rawReleases, installed.value)
        releases.value = ReleasesUiState(entries = entries, loading = loading, fetchedAt = fetchedAt, error = error)
    }

    /** Calls `kernel.pairing.preview` using the specified signed-in workspace. Returns the requesting device name. */
    suspend fun previewPairing(homeId: String, code: String): String {
        val w = kit.bridge().workspace(homeId)
        val res = w.call("kernel.pairing.preview", JsonObject(mapOf("code" to JsonPrimitive(cleanCode(code)))))
        return res.jsonPrimitive.content
    }

    /** Calls `kernel.pairing.approve` using the specified signed-in workspace. */
    suspend fun approvePairing(homeId: String, code: String) {
        val w = kit.bridge().workspace(homeId)
        w.call("kernel.pairing.approve", JsonObject(mapOf("code" to JsonPrimitive(cleanCode(code)))))
    }

    /** Finds signed-in homes matching a server URL (normalized host/scheme). */
    fun homesForServer(server: String): List<Home> {
        val target = normalizeServer(server)
        return kit.homes.value.filter { normalizeServer(it.server) == target }
    }

    companion object {
        const val DEFAULT_SERVER = "app.twodb.io"

        fun cleanCode(code: String): String = code.trim().uppercase()

        fun normalizeServer(server: String): String {
            val s = server.trim().lowercase().trimEnd('/')
            return when {
                s.startsWith("https://") -> s
                s.startsWith("http://") -> s
                s.isEmpty() -> ""
                else -> "https://$s"
            }
        }
    }
}
