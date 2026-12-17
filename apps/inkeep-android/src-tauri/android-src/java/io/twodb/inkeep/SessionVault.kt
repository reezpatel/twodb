package io.twodb.inkeep

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Keystore-backed seal/open for the signed-in session. The AES/GCM key is generated inside
 * `AndroidKeyStore` and never leaves it; the Rust core only ever sees `IV(12) || ciphertext`.
 *
 * Called from Rust through a single JNI entry point ([transform]); `mode` 1 = encrypt, 2 = decrypt.
 */
object SessionVault {
    private const val ALIAS = "io.twodb.inkeep.session"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_LENGTH = 12
    private const val TAG_BITS = 128

    @Volatile
    private var appContext: Context? = null

    /** Registered by [MainActivity] / [InkeepApp] at process start. */
    fun install(context: Context) {
        appContext = context.applicationContext
    }

    @JvmStatic
    fun context(): Context = appContext ?: error("SessionVault.install() was not called")

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    fun seal(plaintext: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(plaintext)
        return iv + encrypted
    }

    fun open(packed: ByteArray): ByteArray {
        if (packed.size < IV_LENGTH) error("sealed payload too short")
        val iv = packed.copyOfRange(0, IV_LENGTH)
        val body = packed.copyOfRange(IV_LENGTH, packed.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, iv))
        return cipher.doFinal(body)
    }

    /** JNI entry point used by `src-tauri/src/keystore.rs`. */
    @JvmStatic
    fun transform(context: Context, mode: Int, alias: String, input: ByteArray): ByteArray {
        // `alias` is accepted for forward compatibility; today only the session alias exists.
        return when (mode) {
            1 -> seal(input)
            2 -> open(input)
            else -> error("unknown mode $mode")
        }
    }
}
