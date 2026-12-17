package io.twodb.inkeep

import android.app.Application

/** Registers the application context for the Kotlin bridges used by Rust and the headless activities. */
class InkeepApp : Application() {
    override fun onCreate() {
        super.onCreate()
        NativeBridge.install(this)
        SessionVault.install(this)
    }
}

