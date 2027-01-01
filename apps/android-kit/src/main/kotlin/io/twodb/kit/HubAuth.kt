package io.twodb.kit

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log

/** Non-secret metadata about a workspace signed into TwoDB Hub on this phone. */
data class HubAccount(
    val id: String,
    val server: String,
    val user: String,
    val userName: String,
    val workspace: String,
    val workspaceName: String,
    val active: Boolean,
)

/** Client helper for sharing login from the TwoDB Hub Android app (`io.twodb.hub`). */
object HubAuth {
    const val HUB_PACKAGE = "io.twodb.hub"
    const val ACTION_SIGN_IN = "io.twodb.hub.ACTION_SIGN_IN"
    val ACCOUNTS_URI: Uri = Uri.parse("content://io.twodb.hub.auth/accounts")

    fun isHubApp(context: Context): Boolean = context.packageName == HUB_PACKAGE

    fun isHubInstalled(context: Context): Boolean {
        if (isHubApp(context)) return false
        return try {
            context.packageManager.resolveActivity(Intent(ACTION_SIGN_IN).setPackage(HUB_PACKAGE), 0) != null
        } catch (_: Exception) {
            false
        }
    }

    /** Reads signed-in workspace metadata published by TwoDB Hub. Returns empty if Hub is absent or signed out. */
    fun queryAccounts(context: Context): List<HubAccount> {
        if (isHubApp(context)) return emptyList()
        return try {
            context.contentResolver.query(ACCOUNTS_URI, null, null, null, null)?.use { c ->
                val iId = c.getColumnIndex("id")
                val iServer = c.getColumnIndex("server")
                val iUser = c.getColumnIndex("user")
                val iUserName = c.getColumnIndex("user_name")
                val iWorkspace = c.getColumnIndex("workspace")
                val iWorkspaceName = c.getColumnIndex("workspace_name")
                val iActive = c.getColumnIndex("active")
                if (iId < 0 || iServer < 0 || iWorkspace < 0) return emptyList()
                val list = ArrayList<HubAccount>(c.count)
                while (c.moveToNext()) {
                    list += HubAccount(
                        id = c.getString(iId).orEmpty(),
                        server = c.getString(iServer).orEmpty(),
                        user = if (iUser >= 0) c.getString(iUser).orEmpty() else "",
                        userName = if (iUserName >= 0) c.getString(iUserName).orEmpty() else "",
                        workspace = c.getString(iWorkspace).orEmpty(),
                        workspaceName = if (iWorkspaceName >= 0) c.getString(iWorkspaceName).orEmpty() else "",
                        active = if (iActive >= 0) c.getInt(iActive) != 0 else false,
                    )
                }
                list.sortedByDescending { it.active }
            }.orEmpty()
        } catch (e: Exception) {
            Log.i(LOG, "hub accounts unavailable: $e")
            emptyList()
        }
    }

    /** Intent that opens TwoDB Hub's one-tap sign-in approval screen for [code]. */
    fun approveIntent(server: String, code: String, appName: String, workspace: String? = null): Intent =
        Intent(ACTION_SIGN_IN).apply {
            setPackage(HUB_PACKAGE)
            putExtra("server", server)
            putExtra("code", code)
            putExtra("app_name", appName)
            if (!workspace.isNullOrBlank()) putExtra("workspace", workspace)
        }
}
