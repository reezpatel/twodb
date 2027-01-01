package io.twodb.unpack

import android.Manifest
import android.os.Bundle
import android.content.pm.ApplicationInfo
import android.print.PrintManager
import android.view.View
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var page: WebView? = null
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, all ->
      val i = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      view.setPadding(i.left, i.top, i.right, i.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
  override fun onWebViewCreate(webView: WebView) {
    page = webView
    if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
    webView.settings.useWideViewPort = true
    webView.settings.loadWithOverviewMode = false
    webView.setInitialScale(0)
    webView.overScrollMode = View.OVER_SCROLL_NEVER
    webView.isVerticalScrollBarEnabled = false
    webView.isHorizontalScrollBarEnabled = false
    webView.settings.mediaPlaybackRequiresUserGesture = false
    // Only the local Unpack page can reach this; Android asks for camera permission when needed.
    webView.webChromeClient = object : WebChromeClient() {
      override fun onPermissionRequest(request: PermissionRequest) {
        val allowedOrigin = (request.origin.scheme == "http" && request.origin.host == "tauri.localhost") ||
          (request.origin.scheme == "https" && request.origin.host == "localhost")
        if (!allowedOrigin) {
          request.deny()
          return
        }
        val camera = request.resources.filter { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }.toTypedArray()
        if (camera.isEmpty() || camera.size != request.resources.size) {
          request.deny()
          return
        }
        if (PermissionHelper.hasPermissions(this@MainActivity, arrayOf(Manifest.permission.CAMERA))) {
          request.grant(camera)
        } else {
          requestPermissions(arrayOf(Manifest.permission.CAMERA)) { granted ->
            if (granted == true) request.grant(camera) else request.deny()
          }
        }
      }
    }
  }

  /** Called only by Rust after the page asks for its print dialog. */
  fun printPage() {
    val webView = page ?: throw IllegalStateException("The page is not ready to print")
    runOnUiThread {
      val adapter = webView.createPrintDocumentAdapter("Unpack labels")
      getSystemService(PrintManager::class.java).print("Unpack labels", adapter, null)
    }
  }
}
