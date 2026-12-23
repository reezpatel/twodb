package io.twodb.inkeep

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest

/** Registers the application context for the Kotlin bridges used by Rust and the headless activities. */
class InkeepApp : Application() {
    override fun onCreate() {
        super.onCreate()
        NativeBridge.install(this)
        SessionVault.install(this)
        watchConnectivity()
    }

    /**
     * Tells Rust when the device is back online so the capture outbox (screenshots taken offline)
     * can drain without the user opening the app. Application-scoped on purpose: this must work
     * while the Snap Key flow is running headlessly and no WebView exists.
     */
    private fun watchConnectivity() {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            .build()
        runCatching {
            cm.registerNetworkCallback(request, object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    if (RustBridge.available()) RustBridge.emit("inkeep://network", "online")
                }
            })
        }
    }
}

