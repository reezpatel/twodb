package io.twodb.hub

import android.app.Application
import io.twodb.hub.rust.openHub
import io.twodb.kit.*
import io.twodb.kit.rust.RustBridge

open class HubApp : Application(), HasKit {
    override val kit by lazy { Kit(this, KitApp("TwoDB Hub", SIGN_IN_LINK, ::open)) }
    val store by lazy { HubStore(this, kit) }

    /** Tests override this with a fake bridge. */
    protected open suspend fun open(): AppBridge =
        RustBridge.open(this, SIGN_IN_LINK, 50_000_000L, BuildConfig.DEBUG, ::openHub)

    override fun onCreate() {
        super.onCreate()
        kit.follow(this)
        store.start()
    }

    override suspend fun synced(w: WorkspaceBridge) {
        store.publishSharedAccounts()
    }

    companion object {
        const val SIGN_IN_LINK = "twodb://signed-in"
    }
}
