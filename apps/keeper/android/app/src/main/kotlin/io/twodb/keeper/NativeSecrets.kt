package io.twodb.keeper

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Keystore-backed values for Rust's Secrets trait. Values are never logged. */
object NativeSecrets {
    private lateinit var context: Context
    private var initialized = false
    private const val STORE = "AndroidKeyStore"
    private const val KEY_NAME = "io.twodb.keeper.secrets.v1"
    private const val PREFIX = "s1:"

    @JvmStatic
    @Synchronized
    fun initialize(context: Context) {
        if (initialized) return
        this.context = context.applicationContext
        // A missing encryption key is an explicit unreadable-secrets error, not a
        // plaintext fallback. The app retains its database and asks to sign in again.
        key()
        initialized = true
    }

    @JvmStatic
    @Synchronized
    fun get(name: String): String? {
        require(initialized) { "Android secrets are not ready" }
        val stored = preferences().getString(name, null) ?: return null
        require(stored.startsWith(PREFIX)) { "Unknown secret encoding" }
        val raw = Base64.decode(stored.substring(PREFIX.length), Base64.NO_WRAP)
        require(raw.size > 12) { "Invalid secret encoding" }
        return String(cipher(Cipher.DECRYPT_MODE, raw).doFinal(raw, 12, raw.size - 12), Charsets.UTF_8)
    }

    @JvmStatic
    @Synchronized
    fun set(name: String, value: String) {
        require(initialized) { "Android secrets are not ready" }
        val cipher = cipher(Cipher.ENCRYPT_MODE, null)
        val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val committed = preferences().edit().putString(
            name,
            PREFIX + Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP),
        ).commit()
        require(committed) { "The encrypted secret could not be stored" }
    }

    @JvmStatic
    @Synchronized
    fun delete(name: String) {
        require(initialized) { "Android secrets are not ready" }
        val committed = preferences().edit().remove(name).commit()
        require(committed) { "The encrypted secret could not be removed" }
    }

    private fun cipher(mode: Int, iv: ByteArray?): Cipher =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            if (mode == Cipher.ENCRYPT_MODE) {
                init(mode, key())
            } else {
                init(mode, key(), GCMParameterSpec(128, iv, 0, 12))
            }
        }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(STORE).apply { load(null) }
        store.getKey(KEY_NAME, null)?.let { return it as SecretKey }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).apply {
            init(
                KeyGenParameterSpec.Builder(
                    KEY_NAME,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setRandomizedEncryptionRequired(true)
                    .build(),
            )
        }.generateKey()
    }

    private fun preferences() = context.getSharedPreferences("native_secrets", Context.MODE_PRIVATE)
}
