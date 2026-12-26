package io.twodb.engage.contacts

import android.Manifest
import android.accounts.Account
import android.accounts.AccountManager
import android.content.ContentProviderOperation
import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.OperationApplicationException
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.os.RemoteException
import android.provider.BaseColumns
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.*
import android.provider.ContactsContract.CommonDataKinds.Event
import android.provider.ContactsContract.Data
import android.provider.ContactsContract.RawContacts
import android.util.Log
import androidx.core.content.edit
import io.twodb.engage.*
import io.twodb.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * The account "TwoDB" in the contacts of the phone, one for each workspace. Only a row that Android has marked as deleted counts as deleted by the user: when the account is removed, its rows disappear without that mark, and nothing happens in Engage.
 */
class Phonebook(private val context: Context, private val bridge: suspend () -> AppBridge) {
    private val kept = context.getSharedPreferences("phonebook", Context.MODE_PRIVATE)
    private val accounts get() = AccountManager.get(context)
    private val all: ContentResolver get() = context.contentResolver
    private val line = Mutex()

    fun wanted(home: String) = kept.getBoolean(home, false)
    private fun accountOf(home: String): Account? = accounts.getAccountsByType(TYPE).firstOrNull { accounts.getUserData(it, HOME) == home }

    /** Adds the account. The permission has to be there. */
    suspend fun switchOn(home: String, name: String) = line.withLock {
        if (accountOf(home) == null) {
            val taken = accounts.getAccountsByType(TYPE).map { it.name }
            val account = Account(generateSequence(1) { it + 1 }.map { if (it == 1) name else "$name ($it)" }.first { it !in taken }, TYPE)
            if (!accounts.addAccountExplicitly(account, null, Bundle().apply { putString(HOME, home) })) throw BridgeException("contacts.no_account", "Android did not add the account.")
            // Without it, contacts that are in no group are not shown.
            all.insert(asAdapter(ContactsContract.Settings.CONTENT_URI, account), ContentValues().apply { put(ContactsContract.Settings.ACCOUNT_NAME, account.name); put(ContactsContract.Settings.ACCOUNT_TYPE, TYPE); put(ContactsContract.Settings.UNGROUPED_VISIBLE, 1); put(ContactsContract.Settings.SHOULD_SYNC, 1) })
            ContentResolver.setIsSyncable(account, ContactsContract.AUTHORITY, 1)
            // Android tells of every change in the contacts app then. Nothing runs by time.
            ContentResolver.setSyncAutomatically(account, ContactsContract.AUTHORITY, true)
        }
        kept.edit(commit = true) { putBoolean(home, true) }
    }
    /** Only from the phone. */
    suspend fun switchOff(home: String) = line.withLock { remove(home) }
    private fun remove(home: String) { kept.edit(commit = true) { remove(home) }; accountOf(home)?.let(accounts::removeAccountExplicitly) }

    /** Both ways, for one workspace. False if it is switched off, or not possible now. */
    suspend fun sync(home: String): Boolean = line.withLock {
        if (!wanted(home)) return@withLock false
        val b = bridge()
        // Signed out: that is never deleting.
        if (b.homes().none { it.id == home }) { remove(home); return@withLock false }
        // The user has removed it in the settings of the phone, which is the same as switching it off here.
        val account = accountOf(home) ?: run { Log.i(LOG, "the account is gone"); kept.edit(commit = true) { remove(home) }; return@withLock false }
        if (!allowed(context)) return@withLock false
        val w = b.workspace(home)
        if (w.states().first().last_sync == null) return@withLock false
        withContext(Dispatchers.IO) { try { fromPhone(w, account); toPhone(w, account) } catch (e: RemoteException) { throw BridgeException("contacts.failed", "The contacts of the phone could not be changed.", detail = "$e") } }
        true
    }
    /** For workspaces that are gone while the app was not running. */
    suspend fun clean(homes: List<String>) = line.withLock { for (a in accounts.getAccountsByType(TYPE)) { val home = accounts.getUserData(a, HOME); if (home !in homes) { accounts.removeAccountExplicitly(a); if (home != null) kept.edit { remove(home) } } } }

    //== From the phone
    private data class Raw(val row: Long, val id: String?, val mark: String?, val written: Written?, val version: Long, val dirty: Boolean, val deleted: Boolean, val contact: Long)
    private fun raws(a: Account): List<Raw> = all.query(asAdapter(RawContacts.CONTENT_URI, a), arrayOf(BaseColumns._ID, RawContacts.SOURCE_ID, RawContacts.SYNC1, RawContacts.SYNC2, RawContacts.VERSION, RawContacts.DIRTY, RawContacts.DELETED, RawContacts.CONTACT_ID), "${RawContacts.ACCOUNT_TYPE} = ? AND ${RawContacts.ACCOUNT_NAME} = ?", arrayOf(a.type, a.name), null)?.use { c ->
        buildList { while (c.moveToNext()) add(Raw(c.getLong(0), c.getString(1), c.getString(2), Written.of(c.getString(3)), c.getLong(4), c.getInt(5) != 0, c.getInt(6) != 0, c.getLong(7))) }
    } ?: throw BridgeException("contacts.failed", "The contacts of the phone cannot be read.")

    private suspend fun fromPhone(w: WorkspaceBridge, a: Account) {
        for (r in raws(a)) {
            if (r.deleted) {
                if (r.id != null) w.call("engage.device.contacts.deleted", buildJsonObject { put("id", r.id) })
                all.delete(at(r.row, a), null, null)
                continue
            }
            if (!r.dirty && r.id != null) continue
            // The id is written down first, so that a crash makes no second contact.
            val id = r.id?.takeIf(Ids::good) ?: Ids.new().also { all.update(at(r.row, a), ContentValues().apply { put(RawContacts.SOURCE_ID, it) }, null, null) }
            val version = versionOf(r.row, a)
            val now = read(r.row)
            val fields = r.written?.meant(now) ?: now
            val picture = photo(r.row)
            val newPhoto = r.written != null && picture?.let(::hash) != r.written.photoHash || r.written == null && picture != null
            if (r.written != null && fields == r.written.given && !newPhoto) { all.update(at(r.row, a), ContentValues().apply { put(RawContacts.DIRTY, 0) }, "${RawContacts.VERSION} = ?", arrayOf("$version")); continue }
            val left = try { w.call("engage.device.contacts.take", buildJsonObject { put("id", id); put("mark", r.mark); put("fields", row(fields)); put("changed_at", changedAt(r.contact)) }) } catch (e: BridgeException) {
                // Such as one without any name. It stays in the phone, and is tried again after the next change.
                if (!e.code.startsWith("engage.") && e.code != "invalid_params") throw e
                Log.i(LOG, "a contact was not taken: ${e.code}"); continue
            }
            if (left !is JsonObject) { delete(a, id); continue }
            var contact: PhoneContact = KitJson.decodeFromJsonElement(left)
            // The next step brings the photo back, as Engage keeps it.
            if (newPhoto) { givePhoto(w, id, picture, r.row); contact = contact.copy(mark = "") }
            write(w, a, contact, r.copy(version = version), !newPhoto)
        }
    }
    private suspend fun givePhoto(w: WorkspaceBridge, id: String, small: ByteArray?, row: Long) {
        try {
            if (small == null) {
                val c: Contact = KitJson.decodeFromJsonElement(w.call("engage.contact.get", buildJsonObject { put("id", id) }))
                w.call("engage.contact.save", buildJsonObject { put("contact", row(c.copy(contact = c.contact.copy(photo = null)))) })
                return
            }
            val file = File(context.cacheDir, "sending/${Ids.new()}").apply { parentFile!!.mkdirs() }
            try {
                file.writeBytes(large(row) ?: small)
                w.call("engage.device.photo", buildJsonObject { put("contact", id); put("kind", if (file.inputStream().use { it.read() } == 0x89) "image/png" else "image/jpeg") }, listOf(FileToSend("", file.path)))
            } finally { file.delete() }
        } catch (e: BridgeException) { Log.i(LOG, "photo: $e") } catch (e: IOException) { Log.i(LOG, "photo: $e") }
    }
    private fun large(row: Long): ByteArray? = try { all.openInputStream(Uri.withAppendedPath(ContentUris.withAppendedId(RawContacts.CONTENT_URI, row), RawContacts.DisplayPhoto.CONTENT_DIRECTORY))?.use { it.readBytes() }?.takeIf { it.isNotEmpty() } } catch (_: IOException) { null }
    private fun photo(row: Long): ByteArray? = all.query(Data.CONTENT_URI, arrayOf(Photo.PHOTO), "${Data.RAW_CONTACT_ID} = ? AND ${Data.MIMETYPE} = ?", arrayOf("$row", Photo.CONTENT_ITEM_TYPE), null)?.use { if (it.moveToFirst()) it.getBlob(0) else null }
    private fun hash(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).take(8).joinToString("") { "%02x".format(it) }
    private fun changedAt(contact: Long): Long = all.query(ContactsContract.Contacts.CONTENT_URI, arrayOf(ContactsContract.Contacts.CONTACT_LAST_UPDATED_TIMESTAMP), "${BaseColumns._ID} = ?", arrayOf("$contact"), null)?.use { if (it.moveToFirst()) it.getLong(0) else 0 } ?: 0

    private fun read(row: Long): PhoneFields {
        var out = PhoneFields(starred = all.query(ContentUris.withAppendedId(RawContacts.CONTENT_URI, row), arrayOf(RawContacts.STARRED), null, null, null)?.use { it.moveToFirst() && it.getInt(0) != 0 } ?: false)
        val values = mutableListOf<PhoneValue>()
        all.query(Data.CONTENT_URI, arrayOf(Data.MIMETYPE, Data.DATA1, Data.DATA2, Data.DATA3, Data.DATA4, Data.DATA5), "${Data.RAW_CONTACT_ID} = ?", arrayOf("$row"), BaseColumns._ID)?.use { c ->
            fun Cursor.text(i: Int) = getString(i).orEmpty()
            while (c.moveToNext()) when (val kind = c.getString(0)) {
                // Someone's second first name belongs to the first one here.
                StructuredName.CONTENT_ITEM_TYPE -> out = out.copy(name = c.text(1), first_name = listOf(c.text(2), c.text(5)).filter { it.isNotEmpty() }.joinToString(" "), last_name = c.text(3))
                Organization.CONTENT_ITEM_TYPE -> out = out.copy(company = c.text(1), job = c.text(4))
                Note.CONTENT_ITEM_TYPE -> out = out.copy(notes = c.text(1))
                Event.CONTENT_ITEM_TYPE -> if (c.getInt(2) == Event.TYPE_BIRTHDAY) birthday(c.text(1))?.let { out = out.copy(birthday = it) }
                in KINDS -> if (c.text(1).isNotBlank()) values += PhoneValue(KINDS.getValue(kind), label(kind, c.getInt(2), c.text(3)), c.text(1))
            }
        }
        return out.copy(values = values.distinct().sortedWith(compareBy({ it.kind }, { it.label }, { it.value })))
    }
    private fun label(kind: String, type: Int, own: String): String = when {
        type == BaseTypes.TYPE_CUSTOM -> own
        kind == Website.CONTENT_ITEM_TYPE -> if (type == Website.TYPE_HOME) "Home" else if (type == Website.TYPE_WORK) "Work" else ""
        kind == Phone.CONTENT_ITEM_TYPE -> when (type) { Phone.TYPE_HOME -> "Home"; Phone.TYPE_WORK -> "Work"; Phone.TYPE_MOBILE -> "Mobile"; else -> "" }
        type == Email.TYPE_HOME -> "Home"
        type == Email.TYPE_WORK -> "Work"
        else -> ""
    }

    //== Into the phone
    private suspend fun toPhone(w: WorkspaceBridge, a: Account) {
        val there = raws(a).filter { it.id != null && !it.deleted }.groupBy { it.id!! }
        // One that Engage has never taken is not named: Engage does not know it, and would call it deleted.
        val known = JsonObject(there.filterValues { it[0].mark != null }.mapValues { JsonPrimitive(it.value[0].mark) })
        val c: ContactChanges = KitJson.decodeFromJsonElement(w.call("engage.device.contacts.changes", buildJsonObject { put("known", known) }))
        for (id in c.gone) if (there[id]?.get(0)?.dirty != true) delete(a, id)
        for (x in c.changed) { val old = there[x.id]?.get(0); if (old?.dirty != true) write(w, a, x, old) }
        // Taking over a photo and then stopping can leave two of one.
        for ((_, twice) in there) for (r in twice.drop(1)) all.delete(at(r.row, a), null, null)
    }
    private fun delete(a: Account, id: String) { all.delete(asAdapter(RawContacts.CONTENT_URI, a), "${RawContacts.SOURCE_ID} = ? AND ${RawContacts.ACCOUNT_TYPE} = ? AND ${RawContacts.ACCOUNT_NAME} = ?", arrayOf(id, a.type, a.name)) }
    /** Nothing happens if the user has changed it since it was read; then it is his turn first. */
    private suspend fun write(w: WorkspaceBridge, a: Account, c: PhoneContact, old: Raw?, withPhoto: Boolean = true) {
        val f = c.fields
        val ops = ArrayList<ContentProviderOperation>()
        fun own(b: ContentProviderOperation.Builder) = b.withValue(RawContacts.SYNC1, c.mark).withValue(RawContacts.STARRED, if (f.starred) 1 else 0).withValue(RawContacts.DIRTY, 0)
        if (old == null) ops += own(ContentProviderOperation.newInsert(asAdapter(RawContacts.CONTENT_URI, a)).withValue(RawContacts.ACCOUNT_NAME, a.name).withValue(RawContacts.ACCOUNT_TYPE, a.type).withValue(RawContacts.SOURCE_ID, c.id)).build()
        else {
            val at = at(old.row, a)
            ops += ContentProviderOperation.newAssertQuery(at).withValue(RawContacts.VERSION, old.version).withExpectedCount(1).build()
            ops += own(ContentProviderOperation.newUpdate(at)).build()
            val ours = (KINDS.keys + setOf(StructuredName.CONTENT_ITEM_TYPE, Organization.CONTENT_ITEM_TYPE, Note.CONTENT_ITEM_TYPE)).toTypedArray()
            ops += ContentProviderOperation.newDelete(asAdapter(Data.CONTENT_URI, a)).withSelection("${Data.RAW_CONTACT_ID} = ? AND (${Data.MIMETYPE} IN (${ours.joinToString { "?" }}) OR ${Data.MIMETYPE} = ? AND ${Data.DATA2} = ${Event.TYPE_BIRTHDAY})", arrayOf("${old.row}", *ours, Event.CONTENT_ITEM_TYPE)).build()
        }
        fun add(kind: String, vararg values: Pair<String, Any?>) {
            if (values.none { (it.first == Data.DATA1 || it.first == Data.DATA2 || it.first == Data.DATA4) && it.second is String && (it.second as String).isNotEmpty() }) return
            val b = ContentProviderOperation.newInsert(asAdapter(Data.CONTENT_URI, a)).withValue(Data.MIMETYPE, kind)
            if (old == null) b.withValueBackReference(Data.RAW_CONTACT_ID, 0) else b.withValue(Data.RAW_CONTACT_ID, old.row)
            for ((k, v) in values) b.withValue(k, v)
            ops += b.build()
        }
        add(StructuredName.CONTENT_ITEM_TYPE, StructuredName.DISPLAY_NAME to f.name, StructuredName.GIVEN_NAME to f.first_name.ifEmpty { null }, StructuredName.FAMILY_NAME to f.last_name.ifEmpty { null })
        add(Organization.CONTENT_ITEM_TYPE, Organization.COMPANY to f.company, Organization.TITLE to f.job, Organization.TYPE to Organization.TYPE_WORK)
        add(Note.CONTENT_ITEM_TYPE, Note.NOTE to f.notes)
        add(Event.CONTENT_ITEM_TYPE, Event.START_DATE to f.birthday.orEmpty(), Event.TYPE to Event.TYPE_BIRTHDAY)
        for (v in f.values) {
            val kind = KINDS.entries.first { it.value == v.kind }.key
            val type = typeOf(kind, v.label)
            add(kind, Data.DATA1 to v.value, Data.DATA2 to type, Data.DATA3 to if (type == BaseTypes.TYPE_CUSTOM) v.label else null)
        }
        val done = try { all.applyBatch(ContactsContract.AUTHORITY, ops) } catch (e: OperationApplicationException) { Log.i(LOG, "changed meanwhile: $e"); return }
        val row = old?.row ?: ContentUris.parseId(done[0].uri!!)
        // Only if it is another one: reading it takes time. If it cannot be fetched now, the next sync tries again.
        val same = !withPhoto || old?.written != null && old.written.photo == c.photo
        val there = same || writePhoto(w, a, c, row)
        // What the contacts app would give now, to see later what the user has changed. The provider divides names and tidies numbers.
        val written = Written(f, read(row), if (!withPhoto || !there) "" else c.photo, photo(row)?.let(::hash))
        all.update(at(row, a), ContentValues().apply { put(RawContacts.SYNC2, KitJson.encodeToString(written)); if (!there) put(RawContacts.SYNC1, "") }, null, null)
    }
    /** False if it is not on this phone and cannot be fetched. */
    private suspend fun writePhoto(w: WorkspaceBridge, a: Account, c: PhoneContact, row: Long): Boolean {
        val bytes = c.photo?.let { Pictures.bytes(w, FileAt("engage__contact", listOf(c.id), it), "large") ?: return false }
        all.delete(asAdapter(Data.CONTENT_URI, a), "${Data.RAW_CONTACT_ID} = ? AND ${Data.MIMETYPE} = ?", arrayOf("$row", Photo.CONTENT_ITEM_TYPE))
        val b = Pictures.decode(java.nio.ByteBuffer.wrap(bytes ?: return true), 720, soft = true) ?: return true
        val out = java.io.ByteArrayOutputStream().also { b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
        try { all.insert(asAdapter(Data.CONTENT_URI, a), ContentValues().apply { put(Data.RAW_CONTACT_ID, row); put(Data.MIMETYPE, Photo.CONTENT_ITEM_TYPE); put(Photo.PHOTO, out) }) } catch (e: RuntimeException) { Log.i(LOG, "photo: $e") }
        return true
    }
    private fun at(row: Long, a: Account) = asAdapter(ContentUris.withAppendedId(RawContacts.CONTENT_URI, row), a)
    private fun versionOf(row: Long, a: Account): Long = all.query(at(row, a), arrayOf(RawContacts.VERSION), null, null, null)?.use { if (it.moveToFirst()) it.getLong(0) else -1 } ?: -1

    companion object {
        const val TYPE = "io.twodb.engage"
        private const val HOME = "home"
        private val KINDS = mapOf(Email.CONTENT_ITEM_TYPE to "email", Phone.CONTENT_ITEM_TYPE to "phone", StructuredPostal.CONTENT_ITEM_TYPE to "address", Website.CONTENT_ITEM_TYPE to "web")
        private fun typeOf(kind: String, label: String): Int = when (label.lowercase()) {
            "" -> when (kind) { Phone.CONTENT_ITEM_TYPE -> Phone.TYPE_OTHER; Website.CONTENT_ITEM_TYPE -> Website.TYPE_OTHER; else -> Email.TYPE_OTHER }
            "home" -> when (kind) { Phone.CONTENT_ITEM_TYPE -> Phone.TYPE_HOME; Website.CONTENT_ITEM_TYPE -> Website.TYPE_HOME; else -> Email.TYPE_HOME }
            "work" -> when (kind) { Phone.CONTENT_ITEM_TYPE -> Phone.TYPE_WORK; Website.CONTENT_ITEM_TYPE -> Website.TYPE_WORK; else -> Email.TYPE_WORK }
            "mobile" -> if (kind == Phone.CONTENT_ITEM_TYPE) Phone.TYPE_MOBILE else BaseTypes.TYPE_CUSTOM
            else -> BaseTypes.TYPE_CUSTOM
        }
        private fun asAdapter(u: Uri, a: Account): Uri = u.buildUpon().appendQueryParameter(ContactsContract.CALLER_IS_SYNCADAPTER, "true").appendQueryParameter(RawContacts.ACCOUNT_NAME, a.name).appendQueryParameter(RawContacts.ACCOUNT_TYPE, a.type).build()
        fun allowed(context: Context) = listOf(Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS).all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
        /** The apps for contacts write it in several ways. */
        fun birthday(t: String): String? = Regex("""^(\d{4}|-)-?(\d\d)-?(\d\d)(T.*)?$""").matchEntire(t.trim())?.let { m -> val (y, mo, d) = m.destructured; if (y == "-") "--$mo-$d" else "$y-$mo-$d" }
    }
}

/** What Engage gave for a contact ([given]), and what the phone has made of it ([kept]). */
@kotlinx.serialization.Serializable
data class Written(val given: PhoneFields, val kept: PhoneFields, val photo: String? = null, val photoHash: String? = null) {
    /** What is still the same as the phone has kept it, is what was given. */
    fun meant(now: PhoneFields): PhoneFields {
        fun <T> one(of: (PhoneFields) -> T): T = if (of(now) == of(kept)) of(given) else of(now)
        val left = now.values.toMutableList()
        // Each value was given as one row, in the same order for each kind and label.
        val same = given.values.filter { g -> val k = pairs[g] ?: g; left.remove(k) }
        return PhoneFields(one { it.name }, one { it.first_name }, one { it.last_name }, one { it.company }, one { it.job }, one { it.notes }, one { it.birthday }, one { it.starred }, (same + left).distinct().sortedWith(compareBy({ it.kind }, { it.label }, { it.value })))
    }
    /** What was given, and what became of it. Android changes only labels and spaces. */
    private val pairs: Map<PhoneValue, PhoneValue> by lazy {
        val left = kept.values.toMutableList()
        given.values.mapNotNull { g -> (left.firstOrNull { it == g } ?: left.firstOrNull { it.kind == g.kind && it.value == g.value } ?: left.firstOrNull { it.kind == g.kind && it.value.filter(Char::isLetterOrDigit) == g.value.filter(Char::isLetterOrDigit) })?.also(left::remove)?.let { g to it } }.toMap()
    }
    companion object { fun of(text: String?): Written? = text?.let { try { KitJson.decodeFromString<Written>(it) } catch (_: IllegalArgumentException) { null } } }
}
