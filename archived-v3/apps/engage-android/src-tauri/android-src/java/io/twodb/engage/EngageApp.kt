package io.twodb.engage

import android.app.Application

class EngageApp : Application() {
    override fun onCreate() {
        super.onCreate()
        NativeBridge.install(this)
        Notifier.ensureChannel(this)
        // Anything left in the queue from before a reboot or an update goes out as soon as there is a network.
        if (SessionVault.load(this) != null) SmsUploader.enqueue(this)
    }
}
