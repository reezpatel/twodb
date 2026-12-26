package io.twodb.engage

import android.accounts.Account
import android.accounts.AccountManager
import android.content.ContentProviderOperation
import android.content.ContentValues
import android.net.Uri
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Note
import android.provider.ContactsContract.CommonDataKinds.Phone as Number
import android.provider.ContactsContract.CommonDataKinds.Photo
import android.provider.ContactsContract.CommonDataKinds.StructuredName
import android.provider.ContactsContract.Data
import android.provider.ContactsContract.RawContacts
import androidx.test.core.app.ApplicationProvider
import io.twodb.engage.contacts.*
import io.twodb.kit.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestEngage::class)
class PhonebookTest {
    private val app: TestEngage = ApplicationProvider.getApplicationContext()
    private val f = FakeEngage()
    private val b get() = app.phonebook
    private val all get() = app.contentResolver
    private val accounts get() = AccountManager.get(app).getAccountsByType(Phonebook.TYPE).toList()
    private val asha = PhoneContact(Ids.new(), "m1", PhoneFields("Asha Rao", "Asha", "Rao", "Garden", "Lead", "Likes tea", "--05-31", true, listOf(PhoneValue("email", "Work", "asha@x.com"), PhoneValue("phone", "", "+91 98765 43210"), PhoneValue("phone", "Boat", "123456"), PhoneValue("web", "", "x.com"))))
    /** What Engage has now. */
    private val engage = linkedMapOf<String, PhoneContact>()

    private lateinit var phonebook: FakePhonebook

    @Before fun phone() {
        phonebook = Phone.contacts(); app.bridge.all += f
        shadowOf(app).grantPermissions(android.Manifest.permission.READ_CONTACTS, android.Manifest.permission.WRITE_CONTACTS)
        engage[asha.id] = asha
        f.phoneChanges = { known -> ContactChanges(engage.values.filter { known[it.id] != it.mark }, known.keys.filter { it !in engage }) }
        // Takes it as it is, with a new mark.
        f.phoneTake = { p -> val id = p.getValue("id").jsonPrimitive.content; PhoneContact(id, "m${engage.size}${p["mark"]}", KitJson.decodeFromJsonElement(p.getValue("fields"))).also { engage[id] = it } }
        f.answers["engage.device.contacts.deleted"] = { p -> engage.remove(p.jsonObject.getValue("id").jsonPrimitive.content); JsonNull }
        runBlocking { b.switchOn(f.home.id, "Garden"); assertTrue(b.sync(f.home.id)) }
    }
    private fun rows(table: String, column: String, where: String? = null): List<String?> = all.query(Uri.parse("content://com.android.contacts/$table"), arrayOf(column), where, null, "_id")!!.use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
    private fun sync() = runBlocking { b.sync(f.home.id) }
    private fun taken() = f.of("engage.device.contacts.take").map { KitJson.decodeFromJsonElement<PhoneFields>(it.jsonObject.getValue("fields")) }
    /** As the contacts app does it. */
    private fun edit(kind: String, column: String, value: String) = all.update(Data.CONTENT_URI, ContentValues().apply { put(column, value) }, "mimetype = ?", arrayOf(kind))

    @Test fun intoThePhone() {
        assertEquals(listOf("Garden"), accounts.map { it.name }); assertEquals(listOf(asha.id), rows("raw_contacts", "sourceid"))
        assertEquals(listOf("Asha Rao", "asha@x.com", "+91 98765 43210", "123456"), rows("data", "data1", "mimetype LIKE '%/name' OR mimetype LIKE '%email%' OR mimetype LIKE '%phone%'"))
        assertEquals(listOf("${Number.TYPE_OTHER}", "0"), rows("data", "data2", "mimetype LIKE '%phone%'")); assertEquals(listOf("--05-31"), rows("data", "data1", "mimetype LIKE '%event%'")); assertEquals(listOf("0"), rows("raw_contacts", "dirty"))
        // Nothing has changed, so nothing goes in circles.
        val v = rows("raw_contacts", "version"); assertTrue(sync()); assertTrue(sync()); assertEquals(v, rows("raw_contacts", "version")); assertTrue(taken().isEmpty())
    }
    @Test fun changedInEngage() {
        engage[asha.id] = asha.copy(mark = "m2", fields = asha.fields.copy(name = "Asha Roy", last_name = "Roy", values = asha.fields.values.take(1))); sync()
        assertEquals(1, rows("raw_contacts", "_id").size); assertEquals(listOf("Asha Roy", "asha@x.com"), rows("data", "data1", "mimetype LIKE '%/name' OR mimetype LIKE '%email%' OR mimetype LIKE '%phone%'")); assertTrue(taken().isEmpty())
        engage.clear(); sync(); assertTrue(rows("raw_contacts", "_id").isEmpty() && rows("data", "_id").isEmpty())
    }
    @Test fun changedInThePhone() {
        edit(Email.CONTENT_ITEM_TYPE, "data1", "new@x.com"); sync()
        val t = taken().single(); assertEquals(asha.fields.copy(values = asha.fields.values.map { if (it.kind == "email") it.copy(value = "new@x.com") else it }.sortedWith(compareBy({ it.kind }, { it.label }, { it.value }))), t); assertEquals("777", f.asked("engage.device.contacts.take")["changed_at"].toString()); assertEquals("\"m1\"", f.asked("engage.device.contacts.take")["mark"].toString())
        assertEquals(listOf("0"), rows("raw_contacts", "dirty")); sync(); assertEquals(1, taken().size)
    }
    /** The provider divides names and tidies numbers by itself. That is no change by the user. */
    @Test fun whatThePhoneMakesOfItIsNoChange() {
        val given = PhoneFields("Dr. Asha Rao", values = listOf(PhoneValue("phone", "", "+91 98765"), PhoneValue("email", "Work", "a@x.com"))); val kept = given.copy(first_name = "Asha", last_name = "Rao", values = listOf(PhoneValue("email", "Work", "a@x.com"), PhoneValue("phone", "", "+9198765")))
        val w = Written(given, kept); assertEquals(given.copy(values = given.values.sortedBy { it.kind }), w.meant(kept)); assertEquals("only the job", given.copy(job = "Lead", values = given.values.sortedBy { it.kind }), w.meant(kept.copy(job = "Lead")))
        assertEquals("one was taken away", listOf("a@x.com"), w.meant(kept.copy(values = kept.values.take(1))).values.map { it.value }); assertEquals("a name was removed", "", w.meant(kept.copy(first_name = "")).first_name)
        // Touched, but the same.
        edit(Note.CONTENT_ITEM_TYPE, "data1", "Likes tea"); assertEquals(listOf("1"), rows("raw_contacts", "dirty")); sync(); assertTrue(taken().isEmpty()); assertEquals(listOf("0"), rows("raw_contacts", "dirty"))
    }
    @Test fun aTidiedNumberComesBackAsItWas() {
        phonebook.tidy = true; engage[asha.id] = asha.copy(mark = "m2"); sync(); assertTrue("+919876543210" in rows("data", "data1", "mimetype LIKE '%phone%'")); assertTrue(taken().isEmpty())
        edit(Note.CONTENT_ITEM_TYPE, "data1", "Likes coffee"); sync(); val t = taken().single(); assertEquals("Likes coffee", t.notes); assertTrue("not changed by the user", "+91 98765 43210" in t.values.map { it.value })
    }
    @Test fun aPhotoChosenInThePhone() {
        f.answers["engage.device.photo"] = { JsonNull }
        val raw = rows("raw_contacts", "_id").single(); all.insert(Data.CONTENT_URI, ContentValues().apply { put("raw_contact_id", raw); put("mimetype", Photo.CONTENT_ITEM_TYPE); put(Photo.PHOTO, byteArrayOf(1, 2, 3)) }); sync()
        assertEquals(asha.id, f.asked("engage.device.photo")["contact"]!!.jsonPrimitive.content); assertEquals("image/jpeg", f.asked("engage.device.photo")["kind"]!!.jsonPrimitive.content); sync(); sync(); assertEquals("only once", 1, f.of("engage.device.photo").size)
    }
    @Test fun aNewOneInThePhone() {
        val raw = all.insert(RawContacts.CONTENT_URI, ContentValues().apply { put("account_name", "Garden"); put("account_type", Phonebook.TYPE) })!!.lastPathSegment!!
        all.insert(Data.CONTENT_URI, ContentValues().apply { put("raw_contact_id", raw); put("mimetype", StructuredName.CONTENT_ITEM_TYPE); put("data1", "Ben Cho"); put("data2", "Ben"); put("data3", "Cho"); put("data5", "J.") })
        // Engage does not take it at first, and it is not lost.
        f.fails = { if (it.endsWith("contacts.take")) wrong("engage.invalid") else null }; sync(); assertEquals(1, engage.size); assertEquals(2, rows("raw_contacts", "_id").size); val id = rows("raw_contacts", "sourceid")[1]; assertTrue(Ids.good(id))
        f.fails = { null }; sync(); assertEquals("Ben J.", taken().last().first_name); assertEquals("the same id as before", setOf(asha.id, id), engage.keys); assertEquals(2, rows("raw_contacts", "_id").size); val n = taken().size; sync(); assertEquals(n, taken().size)
    }
    private fun wrong(code: String) = BridgeException(code, code)
    @Test fun deletedInThePhone() {
        all.delete(RawContacts.CONTENT_URI, "sourceid = ?", arrayOf(asha.id)); assertEquals(listOf("1"), rows("raw_contacts", "deleted")); sync()
        assertTrue(engage.isEmpty()); assertTrue(rows("raw_contacts", "_id").isEmpty()); assertEquals(1, f.of("engage.device.contacts.deleted").size)
    }
    /** The most important thing here: what is gone from the phone because the account is gone was never deleted by anybody. */
    @Test fun leavingIsNotDeleting() {
        val home = f.home.id
        fun nothingDeleted(what: String) = assertTrue(what, f.of("engage.device.contacts.deleted").isEmpty() && engage.isNotEmpty())
        // The user removes the account in the settings of the phone. Android then deletes its contacts itself.
        AccountManager.get(app).removeAccountExplicitly(accounts.single()); all.delete(RawContacts.CONTENT_URI.buildUpon().appendQueryParameter("caller_is_syncadapter", "true").build(), null, null)
        assertFalse(sync()); assertFalse("it stays off", b.wanted(home)); assertFalse(sync()); assertTrue(accounts.isEmpty()); nothingDeleted("account removed")
        runBlocking { b.switchOn(home, "Garden") }; assertTrue(sync()); assertEquals(1, rows("raw_contacts", "_id").size); runBlocking { b.switchOff(home) }; assertFalse(sync()); nothingDeleted("switched off"); assertTrue(accounts.isEmpty())
        // Signed out while something in the phone is marked as deleted.
        runBlocking { b.switchOn(home, "Garden") }; sync(); all.delete(RawContacts.CONTENT_URI, null, null); app.bridge.all.clear(); assertFalse(sync()); assertTrue(accounts.isEmpty()); nothingDeleted("signed out")
        app.bridge.all += f; runBlocking { b.switchOn(home, "Garden"); app.bridge.all.clear(); b.clean(emptyList()) }; assertTrue(accounts.isEmpty()); assertFalse(b.wanted(home)); nothingDeleted("gone while the app was closed")
    }
    @Test fun withoutThePermissionNothingHappens() {
        shadowOf(app).denyPermissions(android.Manifest.permission.WRITE_CONTACTS); engage.clear(); assertFalse(sync()); assertEquals(1, rows("raw_contacts", "_id").size); assertTrue("comes back when it is given again", b.wanted(f.home.id))
        shadowOf(app).grantPermissions(android.Manifest.permission.WRITE_CONTACTS); f.state.value = SyncState(); assertFalse("before the first sync, nobody knows what is there", sync()); assertEquals(1, rows("raw_contacts", "_id").size)
    }
    @Test fun twoWorkspaces() {
        val g = FakeEngage("home-2"); app.bridge.all += g; runBlocking { b.switchOn("home-2", "Garden") }; assertEquals(listOf("Garden", "Garden (2)"), accounts.map { it.name }.sorted())
        g.phoneChanges = { ContactChanges(listOf(asha.copy(id = Ids.new()))) }; runBlocking { b.sync("home-2"); b.switchOff("home-2") }; assertEquals(listOf("Garden"), accounts.map { it.name })
        sync(); assertEquals("each only its own", 1, rows("raw_contacts", "_id", "account_name = 'Garden'").size)
    }
    @Test fun changedWhileItWasWritten() {
        // The user changes it between reading and writing: his change stays and is taken next time.
        engage[asha.id] = asha.copy(mark = "m2", fields = asha.fields.copy(company = "Other")); val real = f.phoneChanges
        f.phoneChanges = { k -> real(k).also { edit(Email.CONTENT_ITEM_TYPE, "data1", "mine@x.com") } }; sync(); assertEquals(listOf("mine@x.com"), rows("data", "data1", "mimetype LIKE '%email%'")); assertEquals(listOf("1"), rows("raw_contacts", "dirty"))
        f.phoneChanges = real; sync(); assertEquals("mine@x.com", taken().single().values.first { it.kind == "email" }.value)
    }
    @Test fun birthdays() { for ((a, b) in listOf("1990-05-31" to "1990-05-31", "19900531" to "1990-05-31", "--05-31" to "--05-31", "1990-05-31T00:00:00Z" to "1990-05-31", "May 31" to null)) assertEquals(b, Phonebook.birthday(a)) }
    @Test fun namesOfNumbers() = runBlocking {
        val n = Names(app, f); assertEquals("only known by the phone", "Asha Rao", n.of("+919876543210")); assertNull(n.of("+4917099999")); assertNull(n.of("BANK")); assertTrue("never uploaded", f.calls.none { it.method.contains("save") })
        f.contact("Asha of Engage", "phone" to "+91 98765 43210"); assertEquals("known for a while", "Asha Rao", n.of("+919876543210")); n.forget(); assertEquals("Asha of Engage", n.of("+919876543210")); assertEquals("Asha of Engage, BANK", n.all(listOf("+919876543210", "BANK"))); assertEquals("Unknown", n.all(emptyList()))
        shadowOf(app).denyPermissions(android.Manifest.permission.READ_CONTACTS); assertNull(Names(app, null).of("+919876543210"))
    }
}
