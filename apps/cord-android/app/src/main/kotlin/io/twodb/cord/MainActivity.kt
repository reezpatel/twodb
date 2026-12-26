package io.twodb.cord

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.content.IntentCompat
import androidx.core.net.toUri
import io.twodb.cord.ui.App
import io.twodb.kit.*
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** What was asked for from outside. It waits until a workspace is open. */
sealed interface Wish {
    data class Open(val home: String?, val route: Route) : Wish
    data class Link(val link: Uri) : Wish
    /** [chat] if it was chosen in the sharing sheet of Android. */
    data class Send(val what: Shared, val home: String?, val chat: String?) : Wish
    data class SignedIn(val link: Uri) : Wish
}
/** Every other app can send such an intent, so nothing of it is trusted. */
fun wishOf(i: Intent, own: String, isReturn: (Uri) -> Boolean): Wish? {
    val data = i.data
    return when (i.action) {
        "open" -> Route.of(i.getStringExtra("path").orEmpty())?.let { Wish.Open(i.getStringExtra("home"), it) }
        Intent.ACTION_VIEW -> if (data == null) null else if (isReturn(data)) Wish.SignedIn(data) else Route.ofLink(data)?.let { Wish.Link(data) }
        Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
            val files = (if (i.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(i, Intent.EXTRA_STREAM, Uri::class.java)) else IntentCompat.getParcelableArrayListExtra(i, Intent.EXTRA_STREAM, Uri::class.java).orEmpty())
                // Another app must not make this one send its own files.
                .filter { it.scheme == "content" && it.authority?.substringAfterLast('@')?.startsWith(own) == false }
            val text = i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty().take(20_000)
            val aim = i.getStringExtra(Intent.EXTRA_SHORTCUT_ID)?.split(' ')?.takeIf { it.size == 2 && Ids.good(it[1]) }
            if (files.isEmpty() && text.isBlank()) null else Wish.Send(Shared(text, files.take(MOST_FILES)), aim?.get(0), aim?.get(1))
        }
        else -> null
    }
}

class MainActivity : ComponentActivity() {
    private val app get() = application as CordApp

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
suspend fun CordApp.fulfil(w: Wish) {
    suspend fun inHome(id: String?): CordSession {
        val shown = (kit.session.value as? Session.In)?.workspace?.home?.id
        if (id != null && id != shown && kit.homes.value.any { it.id == id }) kit.choose(id)
        // While nobody is signed in, it waits.
        return session.first { s -> s != null && s.w === (kit.session.value as? Session.In)?.workspace }!!
    }
    when (w) {
        is Wish.SignedIn -> kit.finishSignIn(w.link)
        is Wish.Open -> inHome(w.home).nav.start(w.route)
        is Wish.Link -> {
            val home = homeOf(w.link, kit.homes.value, (kit.session.value as? Session.In)?.workspace?.home)
            val s = inHome(home?.id)
            if (home == null) s.say("This link is of another server: ${w.link.host}") else Route.ofLink(w.link)?.let(s.nav::start)
        }
        is Wish.Send -> { val s = inHome(w.home); if (w.chat != null && s.w.home.id == w.home) s.take(w.what, w.chat) else s.shared.value = w.what }
    }
}
/** The workspace whose server has written this link. The one that is open counts first. */
fun homeOf(link: Uri, homes: List<Home>, open: Home?): Home? = (listOfNotNull(open) + homes).firstOrNull { h -> h.server.toUri().let { it.scheme == link.scheme && it.encodedAuthority.equals(link.encodedAuthority, ignoreCase = true) } }
