package io.twodb.engage

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.content.IntentCompat
import androidx.core.net.toUri
import io.twodb.engage.sms.numbersOf
import io.twodb.engage.ui.App
import io.twodb.kit.*
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** What was asked for from outside. It waits until a workspace is open. */
sealed interface Wish {
    data class Open(val home: String?, val route: Route) : Wish
    data class Link(val link: Uri) : Wish
    data class Write(val what: Shared) : Wish
    data class SignedIn(val link: Uri) : Wish
    /** Gmail is already connected on the server; this id is only a hint to refresh its account. */
    data class GmailConnected(val account: String) : Wish
}
private val WRITES = setOf("sms", "smsto", "mms", "mmsto")
/** Every other app can send such an intent, so nothing of it is trusted, and nothing is sent without the user. */
fun wishOf(i: Intent, own: String, isReturn: (Uri) -> Boolean): Wish? {
    val data = i.data
    val text = i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty().take(100_000)
    val scheme = data?.scheme?.lowercase()
    fun people(key: String) = i.getStringArrayExtra(key).orEmpty().flatMap { readPeople(it) }.filter { isAddress(it.address) }.take(100)
    fun files() = (if (i.action == Intent.ACTION_SEND_MULTIPLE) IntentCompat.getParcelableArrayListExtra(i, Intent.EXTRA_STREAM, Uri::class.java).orEmpty() else listOfNotNull(IntentCompat.getParcelableExtra(i, Intent.EXTRA_STREAM, Uri::class.java)))
        // Another app must not make this one send its own files.
        .filter { it.scheme == "content" && it.authority?.substringAfterLast('@')?.startsWith(own) == false }.take(100)
    fun mail(s: Start) = Wish.Write(Shared(s.copy(recipients = withoutDoubles(s.recipients + people(Intent.EXTRA_EMAIL)), cc = withoutDoubles(s.cc + people(Intent.EXTRA_CC)), bcc = withoutDoubles(s.bcc + people(Intent.EXTRA_BCC)), subject = s.subject.ifEmpty { i.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty().take(1000) }, text = s.text.ifEmpty { text }), files()))
    return when (i.action) {
        "open" -> Route.of(i.getStringExtra("path").orEmpty())?.let { Wish.Open(i.getStringExtra("home"), it) }
        Intent.ACTION_VIEW, Intent.ACTION_SENDTO -> when {
            data == null -> null
            isReturn(data) -> Wish.SignedIn(data)
            scheme == "twodb-engage" && data.host == "gmail-connected" -> data.takeIf { it.queryParameterNames == setOf("account") }?.getQueryParameter("account")?.takeIf(Ids::good)?.let(Wish::GmailConnected)
            scheme == "mailto" -> mail(readMailto(data.toString()))
            scheme in WRITES -> {
                val body = data.schemeSpecificPart.substringAfter('?', "").split('&').firstOrNull { it.startsWith("body=", ignoreCase = true) }?.substring(5).orEmpty()
                Wish.Open(null, Route.SmsNew(numbersOf(data).joinToString(", "), body.ifEmpty { i.getStringExtra("sms_body") ?: text }.take(MOST_SMS)))
            }
            else -> Route.ofLink(data)?.let { Wish.Link(data) }
        }
        Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> mail(Start()).takeIf { it.what != Shared(Start()) }
        else -> null
    }
}

class MainActivity : ComponentActivity() {
    private val app get() = application as EngageApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { App(app) }
        val wish = if (savedInstanceState == null) wishOf(intent, packageName, app.kit::isReturn) else null
        app.kit.scope.launch { app.kit.start(); wish?.let { app.fulfil(it) } }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val wish = wishOf(intent, packageName, app.kit::isReturn) ?: return
        app.kit.scope.launch { app.kit.start(); app.fulfil(wish) }
    }
}

/** Does it in the workspace that it is for. */
suspend fun EngageApp.fulfil(w: Wish) {
    suspend fun inHome(id: String?): EngageSession {
        val shown = (kit.session.value as? Session.In)?.workspace?.home?.id
        if (id != null && id != shown && kit.homes.value.any { it.id == id }) kit.choose(id)
        // While nobody is signed in, it waits.
        return session.first { s -> s != null && s.w === (kit.session.value as? Session.In)?.workspace }!!
    }
    when (w) {
        is Wish.SignedIn -> kit.finishSignIn(w.link)
        is Wish.GmailConnected -> {
            val s = inHome(null)
            s.store.syncNow()
            s.nav.go(Route.Settings("accounts"))
            s.say("Google connected the account. Its mail is being read.")
        }
        // Messages belong to the workspace of the phone.
        is Wish.Open -> inHome(w.home ?: Choices(this).smsHome.takeIf { w.route is Route.SmsNew || w.route is Route.SmsList }).nav.start(w.route)
        is Wish.Link -> {
            val home = homeOf(w.link, kit.homes.value, (kit.session.value as? Session.In)?.workspace?.home)
            val s = inHome(home?.id)
            if (home == null) s.say("This link is of another server: ${w.link.host}") else Route.ofLink(w.link)?.let(s.nav::start)
        }
        is Wish.Write -> { val s = inHome(null); s.store.known.first { it.ready }; s.write(w.what.start, w.what.files) ?: Log.i(LOG, "no account to write with") }
    }
}
/** The workspace whose server has written this link. The one that is open counts first. */
fun homeOf(link: Uri, homes: List<Home>, open: Home?): Home? = (listOfNotNull(open) + homes).firstOrNull { h -> h.server.toUri().let { it.scheme == link.scheme && it.encodedAuthority.equals(link.encodedAuthority, ignoreCase = true) } }
