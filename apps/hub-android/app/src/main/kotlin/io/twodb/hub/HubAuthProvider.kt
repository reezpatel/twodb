package io.twodb.hub

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Non-secret metadata published by TwoDB Hub so other TwoDB Android apps can offer
 * "Continue as <user> on <server>" without ever exposing keys or credentials.
 */
@Serializable
data class SharedAccountMeta(
    val id: String,
    val server: String,
    val user: String,
    val userName: String,
    val workspace: String,
    val workspaceName: String,
    val active: Boolean,
)

object SharedAccountsStore {
    private const val PREFS = "hub-shared-accounts"
    private const val KEY = "accounts"
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    fun save(context: Context, accounts: List<SharedAccountMeta>) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY, json.encodeToString(kotlinx.serialization.builtins.ListSerializer(SharedAccountMeta.serializer()), accounts))
            .apply()
        context.contentResolver.notifyChange(HubAuthProvider.ACCOUNTS_URI, null)
    }

    fun load(context: Context): List<SharedAccountMeta> {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return emptyList()
        return try {
            json.decodeFromString(kotlinx.serialization.builtins.ListSerializer(SharedAccountMeta.serializer()), raw)
        } catch (_: Exception) {
            emptyList()
        }
    }
}

/**
 * Exported read-only ContentProvider at `content://io.twodb.hub.auth/accounts`.
 * Only exposes non-sensitive display metadata (server, user name, workspace name).
 * Actual login handoff happens via explicit user-approved pairing in [ApproveSignInActivity].
 */
class HubAuthProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor? {
        val ctx = context ?: return null
        if (uri.path != "/accounts") return null
        val accounts = SharedAccountsStore.load(ctx)
        val cursor = MatrixCursor(COLUMNS, accounts.size)
        for (a in accounts) {
            cursor.addRow(arrayOf<Any>(a.id, a.server, a.user, a.userName, a.workspace, a.workspaceName, if (a.active) 1 else 0))
        }
        return cursor
    }

    override fun getType(uri: Uri): String? =
        if (uri.path == "/accounts") "vnd.android.cursor.dir/vnd.io.twodb.hub.account" else null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException("Read-only provider")
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = throw UnsupportedOperationException("Read-only provider")
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = throw UnsupportedOperationException("Read-only provider")

    companion object {
        const val AUTHORITY = "io.twodb.hub.auth"
        val ACCOUNTS_URI: Uri = Uri.parse("content://$AUTHORITY/accounts")
        val COLUMNS = arrayOf("id", "server", "user", "user_name", "workspace", "workspace_name", "active")
    }
}
