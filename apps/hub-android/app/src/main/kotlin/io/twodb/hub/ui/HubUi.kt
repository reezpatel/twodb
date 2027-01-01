package io.twodb.hub.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import io.twodb.hub.HubApp
import io.twodb.kit.*

enum class HubTab(val label: String, val icon: ImageVector) {
    Apps("Apps", Icons.Download),
    Account("Account", Icons.UserRound),
    Settings("Settings", Icons.Settings),
}

@Composable
fun HubUi(app: HubApp) {
    KitTheme {
        ToastArea {
            val toasts = LocalToasts.current
            LaunchedEffect(Unit) {
                app.store.messages.collect { toasts.say(it) }
            }

            var tab by rememberSaveable { mutableStateOf(HubTab.Apps) }
            var addingServer by rememberSaveable { mutableStateOf(false) }

            val session by app.kit.session.collectAsState()
            val releasesState by app.store.releases.collectAsState()
            val updateCount = remember(releasesState.entries) { releasesState.entries.count { it.hasUpdate } }

            // When a new sign-in finishes while on "Add another server", close that screen.
            val arrivals by app.kit.arrivals.collectAsState()
            LaunchedEffect(arrivals) {
                if (arrivals > 0 && addingServer) addingServer = false
            }

            if (addingServer) {
                SignInScreen(app.kit, onBack = { addingServer = false })
            } else {
                Column(Modifier.fillMaxSize().background(look.paper)) {
                    Box(Modifier.weight(1f).fillMaxWidth()) {
                        when (tab) {
                            HubTab.Apps -> AppsScreen(
                                app = app,
                                onGoAccount = { tab = HubTab.Account },
                            )
                            HubTab.Account -> AccountScreen(
                                app = app,
                                onAddServer = { addingServer = true },
                            )
                            HubTab.Settings -> SettingsScreen(
                                app = app,
                                onGoApps = { tab = HubTab.Apps },
                            )
                        }
                    }

                    HorizontalDivider(color = look.outline)
                    NavigationBar(
                        containerColor = look.level2,
                        tonalElevation = 0.dp,
                    ) {
                        for (item in HubTab.entries) {
                            val selected = tab == item
                            NavigationBarItem(
                                selected = selected,
                                onClick = { tab = item },
                                icon = {
                                    if (item == HubTab.Apps && updateCount > 0) {
                                        BadgedBox(badge = { Badge(containerColor = look.ionDeep, contentColor = look.onIon) { Text("$updateCount") } }) {
                                            Icon(item.icon, null, Modifier.size(20.dp))
                                        }
                                    } else {
                                        Icon(item.icon, null, Modifier.size(20.dp))
                                    }
                                },
                                label = { Text(item.label, style = MaterialTheme.typography.labelMedium) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = look.ink,
                                    selectedTextColor = look.ink,
                                    unselectedIconColor = look.muted,
                                    unselectedTextColor = look.muted,
                                    indicatorColor = look.level4,
                                ),
                            )
                        }
                    }
                }
            }

            RemovedDialogs(app.kit)
            if (session is Session.Failed) {
                val why = (session as Session.Failed).why
                AlertDialog(
                    onDismissRequest = {},
                    confirmButton = {
                        val scope = rememberCoroutineScope()
                        TextButton("Try again", { scope.launchCatching({}) { app.kit.start() } })
                    },
                    containerColor = look.level3,
                    title = { Text("Could not open TwoDB Hub") },
                    text = { Text(why) },
                )
            }
        }
    }
}
