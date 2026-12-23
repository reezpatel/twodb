package io.twodb.membrain

import android.app.Application

class MembrainApp : Application() {
    override fun onCreate() {
        super.onCreate()
        NativeBridge.install(this)
    }
}
