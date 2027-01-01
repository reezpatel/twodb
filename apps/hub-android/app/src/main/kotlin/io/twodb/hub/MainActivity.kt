package io.twodb.hub

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import io.twodb.hub.ui.HubUi
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val app get() = application as HubApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { HubUi(app) }
        val data = if (savedInstanceState == null) intent?.data else null
        app.kit.scope.launch {
            app.kit.start()
            if (data != null && app.kit.isReturn(data)) {
                app.kit.finishSignIn(data)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val data = intent.data ?: return
        if (app.kit.isReturn(data)) {
            app.kit.scope.launch {
                app.kit.start()
                app.kit.finishSignIn(data)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        app.store.refreshInstalled()
        app.store.installer.resumePendingIfPermitted()
    }
}
