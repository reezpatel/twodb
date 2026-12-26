package io.twodb.kit

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Cannot be read or saved now, e.g. because the phone was not unlocked yet. Another try later may work. */
class NotNow(cause: Throwable) : Exception(cause.message ?: cause.javaClass.simpleName, cause)

/** The key that never leaves the phone. */
interface PhoneKey {
    /** Null if there is none (any more). */
    fun find(): SecretKey?
    fun make(): SecretKey
}

/**
 * Small secrets, such as the keys of the databases. They are encrypted with a key that is in the Android Keystore and that nobody can read, not even
 * this app. No fingerprint is needed, as the app also syncs in the background.
 */
@SuppressLint("ApplySharedPref", "UseKtx") // It has to be on the disk before it counts as saved, and `edit(commit)` hides whether it is.
class KeystoreSecrets(private val kept: SharedPreferences, private val key: PhoneKey = KeystoreKey()) {
    constructor(context: Context) : this(context.getSharedPreferences("twodb-secrets", Context.MODE_PRIVATE))

    /**
     * Null means that it is not there, or can never be read again. For that, [NotNow] must not be thrown, or the app could not be used any more; and
     * the other way round, a database is deleted if its key is missing for good.
     */
    @Synchronized
    fun get(name: String): String? {
        val saved = kept.getString(name, null) ?: return null
        val bytes = try { Base64.decode(saved, Base64.NO_WRAP) } catch (_: IllegalArgumentException) { return null }
        if (bytes.size <= NONCE) return null
        // The Keystore of some phones fails once in a while without a reason.
        repeat(2) { if (it > 0) Thread.sleep(50); try { return open(name, bytes) } catch (e: NotNow) { last = e } }
        throw last!!
    }
    private var last: NotNow? = null
    private fun open(name: String, bytes: ByteArray): String? = try {
        key.find()?.let { k ->
            val c = Cipher.getInstance(HOW)
            c.init(Cipher.DECRYPT_MODE, k, GCMParameterSpec(128, bytes, 0, NONCE))
            // A value cannot be put in the place of another one.
            c.updateAAD(name.toByteArray())
            String(c.doFinal(bytes, NONCE, bytes.size - NONCE))
        }
    } catch (_: AEADBadTagException) { null
    } catch (_: KeyPermanentlyInvalidatedException) { null
    } catch (e: Exception) { throw NotNow(e) }

    @Synchronized
    fun set(name: String, value: String) {
        val saved = try {
            val c = Cipher.getInstance(HOW)
            c.init(Cipher.ENCRYPT_MODE, key.find() ?: key.make())
            c.updateAAD(name.toByteArray())
            c.iv + c.doFinal(value.toByteArray())
        } catch (e: Exception) { throw NotNow(e) }
        if (!kept.edit().putString(name, Base64.encodeToString(saved, Base64.NO_WRAP)).commit()) throw NotNow(IllegalStateException("The disk is full."))
    }
    @Synchronized
    fun delete(name: String) {
        if (kept.contains(name) && !kept.edit().remove(name).commit()) throw NotNow(IllegalStateException("The disk is full."))
    }
    private companion object {
        const val HOW = "AES/GCM/NoPadding"
        const val NONCE = 12
    }
}

/** In the Android Keystore. */
class KeystoreKey(private val alias: String = "twodb-secrets") : PhoneKey {
    private val store by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }
    override fun find() = store.getKey(alias, null) as SecretKey?
    override fun make(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
        init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build(),
        )
        generateKey()
    }
}
