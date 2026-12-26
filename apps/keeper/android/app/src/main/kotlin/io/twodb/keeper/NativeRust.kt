package io.twodb.keeper

/** JNI boundary for the production keeper-client. The app contains no second sync engine. */
object NativeRust {
    private var loaded = false

    @Synchronized
    fun available(): Boolean = try {
        if (!loaded) {
            System.loadLibrary("keeper_client")
            loaded = true
        }
        true
    } catch (_: UnsatisfiedLinkError) {
        false
    }

    @JvmStatic external fun newService(): String
    @JvmStatic external fun call(service: String, method: String, args: String): String
    @JvmStatic external fun openAndroid(service: String, args: String): String
    @JvmStatic external fun closeService(service: String): String
}
