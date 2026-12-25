package io.twodb.unpack

/** JNI is the only Rust binding used by this app. */
object NativeRust {
    init {
        System.loadLibrary("unpack_client")
    }

    @JvmStatic external fun newService(): String
    @JvmStatic external fun call(service: String, method: String, args: String): String
    @JvmStatic external fun openAndroid(service: String, args: String): String
    @JvmStatic external fun closeService(service: String): String
}
