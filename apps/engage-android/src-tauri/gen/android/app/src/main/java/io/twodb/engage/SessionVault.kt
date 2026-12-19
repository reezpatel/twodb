package io.twodb.engage

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** The signed-in Console session. `apiKey` is a workspace API key scoped to the `engage` plugin. */
data class Session(val base: String, val apiKey: String, val workspaceId: String, val workspaceName: String, val userName: String) {
    fun toJson(): String = JSONObject().put("base", base).put("apiKey", apiKey).put("workspaceId", workspaceId).put("workspaceName", workspaceName).put("userName", userName).toString()

    companion object {
        fun fromJson(raw: String): Session? = runCatching {
            val o = JSONObject(raw)
            Session(o.getString("base").trimEnd('/'), o.getString("apiKey"), o.getString("workspaceId"), o.optString("workspaceName"), o.optString("userName"))
        }.getOrNull()
    }
}

/**
 * Keystore-backed storage for the session. The AES/GCM key lives in `AndroidKeyStore` and never leaves
 * it; SharedPreferences only holds `base64(IV || ciphertext)`, which is useless without the key.
 * Kotlin owns this on purpose: the SMS upload worker has to read the session while no WebView (and no
 * Rust core) is running.
 */
object SessionVault {
    private const val ALIAS = "io.twodb.engage.session"
    private const val PREFS = "engage_session"
    private const val KEY = "sealed"
    private const val IV_LENGTH = 12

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

    private fun seal(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        return cipher.iv + cipher.doFinal(plain)
    }

    private fun open(packed: ByteArray): ByteArray {
        require(packed.size > IV_LENGTH) { "sealed payload too short" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, packed.copyOfRange(0, IV_LENGTH)))
        return cipher.doFinal(packed.copyOfRange(IV_LENGTH, packed.size))
    }

    fun load(context: Context): Session? {
        val sealed = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return null
        return runCatching { Session.fromJson(String(open(Base64.decode(sealed, Base64.NO_WRAP)))) }.getOrNull()
    }

    fun save(context: Context, session: Session) {
        val sealed = Base64.encodeToString(seal(session.toJson().toByteArray()), Base64.NO_WRAP)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, sealed).apply()
    }

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply()
    }
}
