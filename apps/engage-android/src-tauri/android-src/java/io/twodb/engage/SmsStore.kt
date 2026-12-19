package io.twodb.engage

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

/** One captured text message waiting to reach (or already on) the server. */
data class QueuedSms(val id: Long, val sender: String, val body: String, val receivedAt: String, val sim: String, val status: String, val error: String?)

/**
 * The on-device queue. A message is written here in the broadcast receiver BEFORE anything else
 * happens, so it survives a dead network, a killed process and a reboot; the uploader drains it.
 * `pending` rows are retried automatically, `failed` rows (the server rejected them) only on request.
 */
class SmsStore private constructor(context: Context) : SQLiteOpenHelper(context.applicationContext, "engage_sms.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """create table sms_queue (
              id integer primary key autoincrement,
              sender text not null, body text not null, received_at text not null, sim text not null default '',
              status text not null default 'pending', error text, created_at integer not null)""",
        )
        db.execSQL("create index sms_queue_status on sms_queue(status, id)")
        db.execSQL("create table meta (k text primary key, v text not null)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    @Synchronized
    fun insert(sender: String, body: String, receivedAt: String, sim: String): Long {
        val v = ContentValues().apply {
            put("sender", sender); put("body", body); put("received_at", receivedAt); put("sim", sim)
            put("created_at", System.currentTimeMillis())
        }
        return writableDatabase.insertOrThrow("sms_queue", null, v)
    }

    @Synchronized
    fun pending(limit: Int): List<QueuedSms> = query("status = 'pending'", limit)

    /** Pending and failed rows, newest first, for the Messages screen. */
    @Synchronized
    fun unsent(limit: Int = 200): List<QueuedSms> = query("status <> 'sent'", limit, "id desc")

    private fun query(where: String, limit: Int, order: String = "id asc"): List<QueuedSms> =
        readableDatabase.query("sms_queue", null, where, null, null, null, order, limit.toString()).use { c ->
            buildList {
                while (c.moveToNext()) add(QueuedSms(c.getLong(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getString(5), c.getString(6)))
            }
        }

    @Synchronized
    fun markSent(ids: List<Long>) = setStatus(ids, "sent", null)

    @Synchronized
    fun markFailed(ids: List<Long>, error: String) = setStatus(ids, "failed", error)

    @Synchronized
    fun retryFailed(): Int = writableDatabase.update("sms_queue", ContentValues().apply { put("status", "pending"); putNull("error") }, "status = 'failed'", null)

    @Synchronized
    fun discard(id: Long) = writableDatabase.delete("sms_queue", "id = ? and status <> 'sent'", arrayOf(id.toString()))

    private fun setStatus(ids: List<Long>, status: String, error: String?) {
        if (ids.isEmpty()) return
        val v = ContentValues().apply { put("status", status); if (error == null) putNull("error") else put("error", error) }
        writableDatabase.update("sms_queue", v, "id in (${ids.joinToString(",")})", null)
    }

    @Synchronized
    fun count(status: String): Int = readableDatabase.rawQuery("select count(*) from sms_queue where status = ?", arrayOf(status)).use { if (it.moveToFirst()) it.getInt(0) else 0 }

    /** Sent rows are only kept briefly: the server is the history. */
    @Synchronized
    fun pruneSent(olderThanMs: Long = 7L * 24 * 3600 * 1000) {
        writableDatabase.delete("sms_queue", "status = 'sent' and created_at < ?", arrayOf((System.currentTimeMillis() - olderThanMs).toString()))
    }

    @Synchronized
    fun meta(key: String): String? = readableDatabase.rawQuery("select v from meta where k = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null }

    @Synchronized
    fun setMeta(key: String, value: String) {
        writableDatabase.insertWithOnConflict("meta", null, ContentValues().apply { put("k", key); put("v", value) }, SQLiteDatabase.CONFLICT_REPLACE)
    }

    /** A different account signed in: messages queued for the previous one must never reach it. */
    @Synchronized
    fun adoptOwner(owner: String) {
        if (meta("owner") != null && meta("owner") != owner) writableDatabase.delete("sms_queue", null, null)
        setMeta("owner", owner)
    }

    companion object {
        @Volatile private var instance: SmsStore? = null
        fun get(context: Context): SmsStore = instance ?: synchronized(this) { instance ?: SmsStore(context).also { instance = it } }

        fun toJson(rows: List<QueuedSms>): String = JSONArray().also { arr ->
            rows.forEach {
                arr.put(JSONObject().put("id", "local-${it.id}").put("localId", it.id).put("sender", it.sender).put("body", it.body).put("receivedAt", it.receivedAt).put("sim", it.sim).put("status", it.status).put("error", it.error ?: JSONObject.NULL))
            }
        }.toString()
    }
}
