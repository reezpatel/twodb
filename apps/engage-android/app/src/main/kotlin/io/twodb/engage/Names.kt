package io.twodb.engage

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.ContactsContract.PhoneLookup
import android.util.Log
import io.twodb.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import java.util.concurrent.ConcurrentHashMap

private fun digits(n: String) = n.filter { it.isDigit() || it == '+' }
fun isNumber(n: String) = Regex("""^\+?[\d\s()/-]{5,}$""").matches(n)
/** Names such as "BANK" cannot be answered. */
fun canAnswer(numbers: List<String>) = numbers.isNotEmpty() && numbers.all { Regex("""^\+?[\d\s()-]{3,}$""").matches(it) }

/** Who has a number: a contact of Engage, or one of the phone. The names of the phone stay on the phone. */
class Names(private val context: Context, private val w: WorkspaceBridge?) {
    private val known = ConcurrentHashMap<String, String>()
    fun forget() = known.clear()
    /** Null if nobody is known. */
    suspend fun of(number: String): String? {
        if (!isNumber(number)) return null
        known[number]?.let { return it.ifEmpty { null } }
        val name = inEngage(number) ?: withContext(Dispatchers.IO) { inPhone(context, number) }
        known[number] = name.orEmpty()
        return name
    }
    suspend fun all(numbers: List<String>): String = numbers.map { of(it) ?: it }.joinToString(", ").ifEmpty { "Unknown" }
    private suspend fun inEngage(number: String): String? {
        val w = w ?: return null
        val page: ContactPage = try {
            KitJson.decodeFromJsonElement(w.call("engage.contact.list", buildJsonObject { put("text", digits(number)); put("group", null as String?); put("starred_only", false); put("after", null as String?); put("count", 5) }))
        } catch (e: BridgeException) { Log.i(LOG, "caller: $e"); return null }
        return page.contacts.firstOrNull { c -> c.values.any { it.kind == "phone" && digits(it.plain.ifEmpty { it.value }) == digits(number) } }?.contact?.name?.ifBlank { null }
    }
    companion object {
        fun allowed(context: Context) = context.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED
        fun inPhone(context: Context, number: String): String? {
            if (!allowed(context)) return null
            return try {
                context.contentResolver.query(Uri.withAppendedPath(PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number)), arrayOf(PhoneLookup.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0)?.ifBlank { null } else null }
            } catch (e: RuntimeException) { Log.i(LOG, "phone book: $e"); null }
        }
    }
}
