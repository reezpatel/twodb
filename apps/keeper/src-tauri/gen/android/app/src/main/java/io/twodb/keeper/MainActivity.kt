package io.twodb.keeper

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    if (NativeBootstrap.headless(intent)) setTheme(R.style.Theme_keeper_app_Translucent)
    enableEdgeToEdge()
    NativeBootstrap.attach(this, intent)
    super.onCreate(savedInstanceState)
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, all ->
      val insets = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    NativeBootstrap.attach(this, intent, existing = true)
    if (intent.action == Intent.ACTION_VIEW && intent.data?.scheme == "keeper" && intent.data?.host == "capture") {
      // CaptureActivity owns consent. Do not treat this link as navigation or save without it.
      startActivity(Intent(this, CaptureActivity::class.java).setAction(Intent.ACTION_VIEW).setData(intent.data))
      return
    }
  }

  override fun onDestroy() {
    NativeBootstrap.detach(this)
    super.onDestroy()
  }

  override fun onWebViewCreate(webView: WebView) {
    if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
    webView.settings.useWideViewPort = true
    webView.settings.loadWithOverviewMode = false
    webView.settings.mediaPlaybackRequiresUserGesture = true
    webView.settings.allowFileAccess = false
    webView.settings.allowContentAccess = false
  }
}
