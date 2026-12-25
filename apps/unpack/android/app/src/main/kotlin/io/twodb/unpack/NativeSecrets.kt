package io.twodb.unpack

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
    private const val ANDROID_KEY_STORE = "AndroidKeyStore"
    private const val KEY_NAME = "io.twodb.unpack.secrets.v1"
    private const val PREFIX = "s1:"

    @JvmStatic
    @Synchronized
    fun get(name: String): String? {
        val bytes = encryptedPreferences().getString(name, null) ?: return null
        require(bytes.startsWith(PREFIX)) { "Unknown secret encoding" }
        val raw = Base64.decode(bytes.substring(PREFIX.length), Base64.NO_WRAP)
        require(raw.size > 12) { "Invalid secret encoding" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
        return String(cipher.doFinal(raw, 12, raw.size - 12), Charsets.UTF_8)
    }

    @JvmStatic
    @Synchronized
    fun set(name: String, value: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val stored = cipher.iv + encrypted
        encryptedPreferences().edit().putString(name, PREFIX + Base64.encodeToString(stored, Base64.NO_WRAP)).commit()
    }

    @JvmStatic
    @Synchronized
    fun delete(name: String) {
        encryptedPreferences().edit().remove(name).commit()
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        store.getKey(KEY_NAME, null)?.let { return it as SecretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE)
        generator.init(
            KeyGenParameterSpec.Builder(KEY_NAME, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return generator.generateKey()
    }

    private fun encryptedPreferences() =
        UnpackApplication.instance.getSharedPreferences("native_secrets", 0)
}
