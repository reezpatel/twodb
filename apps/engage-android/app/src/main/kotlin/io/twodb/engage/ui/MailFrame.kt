package io.twodb.engage.ui

import android.annotation.SuppressLint
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.platform.LocalContext
import io.twodb.engage.*
import io.twodb.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayInputStream

/** A picture for a mail: its kind and its bytes. */
class Picture(val kind: String, val bytes: ByteArray)

/**
 * Answers everything that the page of a mail asks for. Nothing ever goes to the network from here: what is not one of the pictures of this mail gets an empty answer.
 */
class FrameClient(private val page: String, private val pictures: List<String>, private val picture: suspend (String) -> Picture?, private val onLink: (String) -> Unit, private val onGone: () -> Unit = {}) : WebViewClient() {
    override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest): WebResourceResponse {
        // Android asks for the page itself too. Wherever a mail wants to lead this frame, it only gets the same page again.
        if (request.isForMainFrame) return WebResourceResponse("text/html", "utf-8", ByteArrayInputStream(page.toByteArray()))
        val url = request.url.toString()
        val n = if (url.startsWith(PICTURES)) url.removePrefix(PICTURES).toIntOrNull() else null
        // On a thread of the WebView that may wait.
        val p = pictures.getOrNull(n ?: -1)?.let { a -> runBlocking { withTimeoutOrNull(60_000) { picture(a) } } }?.takeIf { isPicture(it.kind) } ?: return nothing()
        return WebResourceResponse(p.kind, null, 200, "OK", mapOf("X-Content-Type-Options" to "nosniff"), ByteArrayInputStream(p.bytes))
    }
    private fun nothing() = WebResourceResponse("text/plain", "utf-8", 404, "Not here", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    /** The page itself never goes anywhere. Links open outside, and only if the user has pressed them. */
    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest): Boolean {
        if (request.hasGesture() && request.isForMainFrame && request.url.scheme?.lowercase() in setOf("http", "https", "mailto", "tel")) onLink(request.url.toString())
        return true
    }
    /** Such as by a mail that needs too much memory. The app goes on. */
    override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean { onGone(); return true }
}

/** Shows only what is given to it. */
@SuppressLint("ViewConstructor")
class FrameView(context: Context) : WebView(context) {
    init {
        settings.apply {
            @SuppressLint("SetJavaScriptEnabled")
            javaScriptEnabled = false
            // The pictures come from FrameClient, and nothing else is loaded.
            blockNetworkLoads = true
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION") allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION") allowUniversalAccessFromFileURLs = false
            domStorageEnabled = false
            setGeolocationEnabled(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
            // A mail that is made for a wide screen is made smaller, and can be made larger with two fingers.
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportMultipleWindows(false)
            safeBrowsingEnabled = false
        }
        isVerticalScrollBarEnabled = false
        overScrollMode = View.OVER_SCROLL_NEVER
    }
}

/** HTML of somebody else. [picture] gives those inside the mail, and those of the internet if [internet] is on. */
@Composable
fun MailFrame(html: String, title: String, modifier: Modifier = Modifier, fold: Boolean = false, internet: Boolean = false, onWaiting: (Boolean) -> Unit = {}, picture: suspend (String) -> Picture? = { null }) {
    val page by produceState<MailPage?>(null, html, fold, internet, title) { value = withContext(Dispatchers.Default) { mailPage(html, fold, internet, title) } }
    val links = LocalUriHandler.current
    val zoom = (LocalDensity.current.fontScale * 100).toInt()
    var gone by remember(html) { mutableStateOf(false) }
    var link by remember { mutableStateOf<String?>(null) }
    val p = page ?: return Loading(modifier)
    LaunchedEffect(p) { onWaiting(p.waiting) }
    if (gone) { Hint("This mail cannot be shown. Save the original to see it.", true); return }
    val get by rememberUpdatedState(picture)
    val open by rememberUpdatedState(links::openUri)
    AndroidView(
        { context ->
            FrameView(context).apply {
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                setOnLongClickListener {
                    val hit = hitTestResult
                    if (hit.type == WebView.HitTestResult.SRC_ANCHOR_TYPE || hit.type == WebView.HitTestResult.EMAIL_TYPE || hit.type == WebView.HitTestResult.PHONE_TYPE) { link = hit.extra; true } else false
                }
            }
        },
        modifier.fillMaxWidth(), onRelease = { it.stopLoading(); it.destroy() },
    ) { v ->
        v.settings.textZoom = zoom
        if (v.tag !== p) {
            v.tag = p
            v.contentDescription = title
            v.webViewClient = FrameClient(p.html, p.pictures, { get(it) }, { open(it) }) { gone = true }
            v.loadDataWithBaseURL(null, p.html, "text/html", "utf-8", null)
        }
    }
    val context = LocalContext.current
    link?.let { a ->
        // Where a link really leads is often not what its text says.
        AlertDialog({ link = null }, { TextButton("Open", { link = null; open(a) }) }, dismissButton = { TextButton("Copy", { link = null; copy(context, a) }, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text("This link leads to") }, text = { Text(a) })
    }
}
