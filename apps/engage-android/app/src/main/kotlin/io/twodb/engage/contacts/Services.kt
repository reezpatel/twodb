package io.twodb.engage.contacts

import android.accounts.AbstractAccountAuthenticator
import android.accounts.Account
import android.accounts.AccountAuthenticatorResponse
import android.accounts.AccountManager
import android.app.Service
import android.content.AbstractThreadedSyncAdapter
import android.content.ContentProviderClient
import android.content.Context
import android.content.Intent
import android.content.SyncResult
import android.os.Bundle
import android.os.IBinder
import android.util.Log
import io.twodb.engage.EngageApp
import io.twodb.engage.Notifier
import io.twodb.engage.Route
import io.twodb.kit.*
import kotlinx.coroutines.runBlocking

/** Android wants this for an account. It has no password and no token: signing in happens in the app. */
class AccountService : Service() {
    private val authenticator by lazy { Authenticator(this) }
    override fun onBind(intent: Intent?): IBinder? = authenticator.iBinder

    private class Authenticator(private val context: Context) : AbstractAccountAuthenticator(context) {
        /** "Add account" in the settings of the phone opens Engage. */
        override fun addAccount(response: AccountAuthenticatorResponse?, accountType: String?, authTokenType: String?, requiredFeatures: Array<out String>?, options: Bundle?) =
            Bundle().apply { putParcelable(AccountManager.KEY_INTENT, Notifier.openIntent(context, null, Route.Settings("phone"))) }
        private fun no() = Bundle().apply { putInt(AccountManager.KEY_ERROR_CODE, AccountManager.ERROR_CODE_UNSUPPORTED_OPERATION); putString(AccountManager.KEY_ERROR_MESSAGE, "Open Engage for this.") }
        override fun editProperties(response: AccountAuthenticatorResponse?, accountType: String?) = no()
        override fun confirmCredentials(response: AccountAuthenticatorResponse?, account: Account?, options: Bundle?) = no()
        override fun getAuthToken(response: AccountAuthenticatorResponse?, account: Account?, authTokenType: String?, options: Bundle?) = no()
        override fun getAuthTokenLabel(authTokenType: String?): String? = null
        override fun updateCredentials(response: AccountAuthenticatorResponse?, account: Account?, authTokenType: String?, options: Bundle?) = no()
        override fun hasFeatures(response: AccountAuthenticatorResponse?, account: Account?, features: Array<out String>?) = Bundle().apply { putBoolean(AccountManager.KEY_BOOLEAN_RESULT, false) }
    }
}

/** Android starts it after the user has changed a contact of the account in another app. */
class SyncService : Service() {
    private val adapter by lazy { Adapter(this) }
    override fun onBind(intent: Intent?): IBinder? = adapter.syncAdapterBinder

    private class Adapter(context: Context) : AbstractThreadedSyncAdapter(context, true) {
        override fun onPerformSync(account: Account, extras: Bundle?, authority: String?, provider: ContentProviderClient?, result: SyncResult) {
            val app = context.applicationContext as EngageApp
            val home = AccountManager.get(context).getUserData(account, "home") ?: return
            try { runBlocking { if (app.phonebook.sync(home)) Background.send(app) } } catch (e: BridgeException) { Log.i(LOG, "contacts: $e"); result.stats.numIoExceptions++ }
        }
    }
}
