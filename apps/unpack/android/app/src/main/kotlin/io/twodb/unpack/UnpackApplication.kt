package io.twodb.unpack

import android.app.Application

class UnpackApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    companion object {
        lateinit var instance: UnpackApplication
            private set
    }
}
