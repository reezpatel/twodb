package io.twodb.engage

import android.app.role.RoleManager
import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.telephony.SubscriptionManager
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowSubscriptionManager
import java.io.File

/** The columns are made as they are needed. SQLite does the asking, as on a phone. */
abstract class FakeProvider : ContentProvider() {
    protected lateinit var db: SQLiteDatabase
    override fun onCreate(): Boolean { db = SQLiteDatabase.create(null); make(); return true }
    abstract fun make()
    override fun getType(uri: Uri): String? = null
    protected fun Uri.id() = lastPathSegment?.toLongOrNull()
    protected fun and(a: String?, b: String?) = listOfNotNull(a, b).joinToString(" AND ") { "($it)" }.ifEmpty { null }
}

/** `content://sms` and `content://mms` of a phone. */
class FakeMessages : FakeProvider() {
    override fun make() {
        shared?.let { db = it; return }
        shared = db
        db.execSQL("CREATE TABLE sms (_id INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT, body TEXT, date INTEGER, date_sent INTEGER DEFAULT 0, read INTEGER DEFAULT 0, seen INTEGER DEFAULT 0, type INTEGER, status INTEGER DEFAULT -1, sub_id INTEGER DEFAULT -1)")
        db.execSQL("CREATE TABLE pdu (_id INTEGER PRIMARY KEY AUTOINCREMENT, date INTEGER, date_sent INTEGER, read INTEGER DEFAULT 0, seen INTEGER, msg_box INTEGER, sub_id INTEGER DEFAULT -1, sub TEXT, m_type INTEGER, v INTEGER, tr_id TEXT, ct_l TEXT, ct_t TEXT, m_size INTEGER, m_id TEXT)")
        db.execSQL("CREATE TABLE addr (_id INTEGER PRIMARY KEY AUTOINCREMENT, msg_id INTEGER, address TEXT, type INTEGER, charset INTEGER)")
        db.execSQL("CREATE TABLE part (_id INTEGER PRIMARY KEY AUTOINCREMENT, mid INTEGER, seq INTEGER, ct TEXT, cl TEXT, name TEXT, text TEXT, chset INTEGER)")
    }
    companion object { var shared: SQLiteDatabase? = null }
    private fun box(u: Uri) = when (u.pathSegments.firstOrNull()) { "inbox" -> 1; "sent" -> 2; "outbox" -> 4; "failed" -> 5; else -> null }
    private fun at(u: Uri): Pair<String, String?> {
        val p = u.pathSegments
        if (u.authority == "sms") return "sms" to (u.id()?.let { "_id = $it" } ?: box(u)?.let { "type = $it" })
        return when { p.getOrNull(1) == "addr" -> "addr" to "msg_id = ${p[0]}"; p.getOrNull(1) == "part" -> "part" to "mid = ${p[0]}"; p.getOrNull(0) == "part" -> "part" to "_id = ${p[1]}"; else -> "pdu" to (u.id()?.let { "_id = $it" } ?: box(u)?.let { "msg_box = $it" }) }
    }
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, order: String?): Cursor { val (t, w) = at(uri); return db.query(t, projection, and(w, selection), args, null, null, order) }
    override fun insert(uri: Uri, values: ContentValues?): Uri {
        val v = ContentValues(values)
        val (t, _) = at(uri)
        when (t) { "sms" -> box(uri)?.let { v.put("type", it) }; "pdu" -> box(uri)?.let { v.put("msg_box", it) }; "part" -> v.put("mid", uri.pathSegments[0]); "addr" -> v.put("msg_id", uri.pathSegments[0]) }
        val id = db.insertOrThrow(t, null, v)
        return if (t == "part") Uri.parse("content://mms/part/$id") else ContentUris.withAppendedId(Uri.parse("content://${uri.authority}"), id)
    }
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?): Int { val (t, w) = at(uri); return db.update(t, values, and(w, selection), args) }
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?): Int { val (t, w) = at(uri); return db.delete(t, and(w, selection), args) }
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor { val f = File(context!!.cacheDir, "part-${uri.id()}"); return ParcelFileDescriptor.open(f, ParcelFileDescriptor.parseMode(mode)) }
}

/** A chosen attachment, with the metadata that another app's document provider supplies. */
class FakeAttachment : ContentProvider() {
    override fun onCreate() = true
    override fun getType(uri: Uri) = "image/jpeg"
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, order: String?): Cursor = android.database.MatrixCursor(arrayOf(android.provider.OpenableColumns.DISPLAY_NAME, android.provider.OpenableColumns.SIZE)).apply { addRow(arrayOf<Any?>("picture.jpg", 3L)) }
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor = ParcelFileDescriptor.open(File(context!!.cacheDir, "picture"), ParcelFileDescriptor.MODE_READ_ONLY)
}

class FakePhonebook : FakeProvider() {
    /** As some phones do: numbers lose their spaces when they are written. */
    var tidy = false
    override fun make() {
        db.execSQL("CREATE TABLE raw_contacts (_id INTEGER PRIMARY KEY AUTOINCREMENT, account_name TEXT, account_type TEXT, sourceid TEXT, sync1 TEXT, sync2 TEXT, version INTEGER DEFAULT 1, dirty INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0, contact_id INTEGER DEFAULT 0, starred INTEGER DEFAULT 0)")
        db.execSQL("CREATE TABLE data (_id INTEGER PRIMARY KEY AUTOINCREMENT, raw_contact_id INTEGER, mimetype TEXT, ${(1..14).joinToString { "data$it TEXT" }}, data15 BLOB)")
    }
    private fun adapter(u: Uri) = u.getQueryParameter("caller_is_syncadapter") == "true"
    private fun touched(u: Uri, row: Long?) { if (row != null) db.execSQL("UPDATE raw_contacts SET version = version + 1" + (if (adapter(u)) "" else ", dirty = 1") + " WHERE _id = $row") }
    private fun table(u: Uri) = u.pathSegments[0]
    private fun mine(u: Uri) = if (table(u) == "raw_contacts" && u.getQueryParameter("account_name") != null) "account_name = '${u.getQueryParameter("account_name")}'" else null
    private fun where(u: Uri, s: String?) = and(and(u.id()?.let { "_id = $it" }, mine(u)), s)
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, order: String?): Cursor? {
        if (table(uri) == "phone_lookup") { val n = uri.lastPathSegment; return db.rawQuery("SELECT n.data1 AS display_name FROM data p JOIN data n ON n.raw_contact_id = p.raw_contact_id AND n.mimetype LIKE '%/name' WHERE p.mimetype LIKE '%phone%' AND replace(p.data1, ' ', '') = ?", arrayOf(n)) }
        if (table(uri) == "contacts") return android.database.MatrixCursor(arrayOf("contact_last_updated_timestamp")).apply { addRow(arrayOf(777L)) }
        return db.query(table(uri), projection, where(uri, selection), args, null, null, order)
    }
    override fun insert(uri: Uri, values: ContentValues?): Uri {
        if (table(uri) == "settings") return uri
        val v = ContentValues(values)
        if (table(uri) == "raw_contacts") { uri.getQueryParameter("account_name")?.let { v.put("account_name", it); v.put("account_type", uri.getQueryParameter("account_type")) }; if (!adapter(uri) && v["dirty"] == null) v.put("dirty", 1) }
        if (tidy && v.getAsString("mimetype").orEmpty().contains("phone")) v.put("data1", v.getAsString("data1").replace(" ", ""))
        val id = db.insertOrThrow(table(uri), null, v)
        if (table(uri) == "data") touched(uri, v.getAsLong("raw_contact_id"))
        return ContentUris.withAppendedId(Uri.parse("content://com.android.contacts/${table(uri)}"), id)
    }
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?): Int {
        val rows = db.query(table(uri), arrayOf(if (table(uri) == "data") "raw_contact_id" else "_id"), where(uri, selection), args, null, null, null).use { c -> buildList { while (c.moveToNext()) add(c.getLong(0)) } }
        val n = db.update(table(uri), values, where(uri, selection), args)
        if (!adapter(uri) || values!!.keySet().any { it !in setOf("sync1", "sync2", "dirty", "sourceid") }) rows.forEach { touched(uri, it) }
        return n
    }
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?): Int {
        val u = where(uri, selection)
        if (table(uri) == "raw_contacts" && !adapter(uri)) return db.update("raw_contacts", ContentValues().apply { put("deleted", 1); put("dirty", 1) }, u, args)
        if (table(uri) == "raw_contacts") db.execSQL("DELETE FROM data WHERE raw_contact_id IN (SELECT _id FROM raw_contacts WHERE $u)", args.orEmpty())
        else db.query("data", arrayOf("raw_contact_id"), u, args, null, null, null).use { while (it.moveToNext()) touched(uri, it.getLong(0)) }
        return db.delete(table(uri), u, args)
    }
}

/** Two SIMs, the role and the stores. */
object Phone {
    fun messages() {
        FakeMessages.shared = null
        for (a in listOf("sms", "mms")) Robolectric.buildContentProvider(FakeMessages::class.java).create(a)
        // It remembers the folders of the test before.
        androidx.core.content.FileProvider::class.java.getDeclaredField("sCache").apply { isAccessible = true }.let { (it.get(null) as HashMap<*, *>).clear() }
    }
    fun contacts(): FakePhonebook = Robolectric.buildContentProvider(FakePhonebook::class.java).create("com.android.contacts").get()
    fun role(context: Context, held: Boolean = true) = shadowOf(context.getSystemService(RoleManager::class.java)).run { addAvailableRole(RoleManager.ROLE_SMS); if (held) addHeldRole(RoleManager.ROLE_SMS) else if (context.getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_SMS)) removeHeldRole(RoleManager.ROLE_SMS) }
    fun sims(context: Context, vararg subs: Int) {
        shadowOf(context as android.app.Application).grantPermissions(android.Manifest.permission.READ_PHONE_STATE, android.Manifest.permission.READ_PHONE_NUMBERS)
        shadowOf(context.getSystemService(SubscriptionManager::class.java)).run {
            setActiveSubscriptionInfoList(subs.map { ShadowSubscriptionManager.SubscriptionInfoBuilder.newBuilder().setId(it).setSimSlotIndex(it - 1).setDisplayName("SIM $it").setCountryIso("in").buildSubscriptionInfo() })
            ShadowSubscriptionManager.setDefaultSmsSubscriptionId(subs.firstOrNull() ?: -1)
            for (s in subs) setPhoneNumber(s, "+9190000000$s")
        }
    }
}
