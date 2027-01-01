package io.twodb.hub

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.IntentCompat
import io.twodb.kit.LOG
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.io.File
import java.io.FileInputStream
import java.net.HttpURLConnection
import java.net.URL

sealed interface InstallState {
    data object Idle : InstallState
    data class Downloading(val release: ApkRelease, val downloaded: Long, val total: Long) : InstallState
    data class Preparing(val release: ApkRelease) : InstallState
    data class WaitingForUser(val release: ApkRelease) : InstallState
    data class PermissionRequired(val release: ApkRelease, val apkPath: String) : InstallState
    data class Succeeded(val release: ApkRelease) : InstallState
    data class Failed(val release: ApkRelease, val reason: String) : InstallState
}

/** Downloads APK releases and installs them via Android's PackageInstaller session API. */
class ApkInstaller(private val context: Context, private val scope: CoroutineScope) {
    /** Active or recent install state keyed by app slug. */
    val states = MutableStateFlow<Map<String, InstallState>>(emptyMap())
    private val jobs = HashMap<String, Job>()
    /** Pending APK waiting for the user to grant "Install unknown apps". */
    @Volatile
    private var pendingAfterPermission: Pair<ApkRelease, File>? = null

    val cacheDir: File get() = File(context.cacheDir, "apks").apply { mkdirs() }

    fun canInstall(): Boolean = context.packageManager.canRequestPackageInstalls()

    fun unknownSourcesSettingsIntent(): Intent = Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:${context.packageName}"),
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    /** Downloads and starts installing [release]. */
    fun install(release: ApkRelease, token: String? = null) {
        synchronized(jobs) {
            jobs.remove(release.slug)?.cancel()
            jobs[release.slug] = scope.launch(Dispatchers.IO) {
                runInstall(release, token)
            }
        }
    }

    fun cancel(slug: String) {
        synchronized(jobs) { jobs.remove(slug)?.cancel() }
        states.update { it - slug }
    }

    fun clearStatus(slug: String) {
        states.update { it - slug }
    }

    /** Called when MainActivity resumes (e.g. after returning from unknown-sources settings). */
    fun resumePendingIfPermitted() {
        val pending = pendingAfterPermission ?: return
        if (!canInstall()) return
        pendingAfterPermission = null
        val (release, file) = pending
        if (!file.isFile) return
        scope.launch(Dispatchers.IO) {
            commitInstall(release, file)
        }
    }

    fun cleanCache(): Long {
        var freed = 0L
        cacheDir.listFiles()?.forEach { f ->
            freed += f.length()
            f.delete()
        }
        return freed
    }

    fun cacheSizeBytes(): Long = cacheDir.listFiles()?.sumOf { it.length() } ?: 0L

    private suspend fun runInstall(release: ApkRelease, token: String?) {
        val target = File(cacheDir, release.assetName)
        val temp = File(cacheDir, "${release.assetName}.part")
        try {
            // Reuse already-downloaded APK if exact size matches.
            val reuse = target.isFile && release.sizeBytes > 0 && target.length() == release.sizeBytes
            if (!reuse) {
                states.update { it + (release.slug to InstallState.Downloading(release, 0L, release.sizeBytes)) }
                downloadWithRedirects(release.downloadUrl, token, temp) { done, total ->
                    states.update { it + (release.slug to InstallState.Downloading(release, done, if (total > 0) total else release.sizeBytes)) }
                }
                if (target.exists()) target.delete()
                check(temp.renameTo(target)) { "Could not save downloaded APK." }
            }

            if (!canInstall()) {
                pendingAfterPermission = release to target
                states.update { it + (release.slug to InstallState.PermissionRequired(release, target.absolutePath)) }
                return
            }

            commitInstall(release, target)
        } catch (e: CancellationException) {
            temp.delete()
            states.update { it - release.slug }
            throw e
        } catch (e: Exception) {
            temp.delete()
            Log.w(LOG, "install failed for ${release.assetName}: $e")
            states.update { it + (release.slug to InstallState.Failed(release, e.message ?: "Download or install failed.")) }
        }
    }

    private suspend fun downloadWithRedirects(url: String, token: String?, dest: File, onProgress: (Long, Long) -> Unit) {
        var current = url
        var redirects = 0
        while (true) {
            currentCoroutineContext().ensureActive()
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 20_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "TwoDB-Hub-Android/${BuildConfig.VERSION_NAME}")
                // Only send GitHub Authorization header to GitHub API hosts, never to S3 redirect targets.
                if (!token.isNullOrBlank() && current.startsWith("https://api.github.com/")) {
                    setRequestProperty("Authorization", "Bearer ${token.trim()}")
                    setRequestProperty("Accept", "application/octet-stream")
                }
            }
            val code = conn.responseCode
            if (code in 301..308) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                check(!loc.isNullOrBlank() && redirects < 8) { "Too many redirects while downloading APK." }
                current = URL(URL(current), loc).toString()
                redirects++
                continue
            }
            if (code !in 200..299) {
                conn.disconnect()
                error("Download failed with HTTP $code.")
            }
            val total = conn.contentLengthLong
            var copied = 0L
            var lastEmit = 0L
            conn.inputStream.use { input ->
                dest.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        copied += n
                        val now = System.currentTimeMillis()
                        if (now - lastEmit >= 120 || copied == total) {
                            lastEmit = now
                            onProgress(copied, total)
                        }
                    }
                }
            }
            conn.disconnect()
            onProgress(copied, if (total > 0) total else copied)
            return
        }
    }

    private fun commitInstall(release: ApkRelease, apkFile: File) {
        states.update { it + (release.slug to InstallState.Preparing(release)) }
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setSize(apkFile.length())
            setAppPackageName(Catalog.describe(release.slug).packageName)
            if (Build.VERSION.SDK_INT >= 31) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val sessionId = installer.createSession(params)
        val session = installer.openSession(sessionId)
        try {
            FileInputStream(apkFile).use { input ->
                session.openWrite(release.assetName, 0, apkFile.length()).use { output ->
                    input.copyTo(output, bufferSize = 64 * 1024)
                    session.fsync(output)
                }
            }
            val intent = Intent(context, InstallResultReceiver::class.java).apply {
                action = InstallResultReceiver.ACTION_RESULT
                putExtra(InstallResultReceiver.EXTRA_SLUG, release.slug)
                putExtra(InstallResultReceiver.EXTRA_VERSION, release.version)
                putExtra(InstallResultReceiver.EXTRA_ASSET, release.assetName)
                putExtra(InstallResultReceiver.EXTRA_APK_PATH, apkFile.absolutePath)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val pending = PendingIntent.getBroadcast(context, sessionId, intent, flags)
            states.update { it + (release.slug to InstallState.WaitingForUser(release)) }
            session.commit(pending.intentSender)
        } catch (e: Exception) {
            session.abandon()
            throw e
        } finally {
            session.close()
        }
    }

    internal fun onInstallResult(slug: String, status: Int, message: String?, apkPath: String?) {
        val current = states.value[slug]
        val release = when (current) {
            is InstallState.WaitingForUser -> current.release
            is InstallState.Preparing -> current.release
            is InstallState.Downloading -> current.release
            else -> ApkRelease(slug, "", "", "", "", 0L, "")
        }
        when (status) {
            PackageInstaller.STATUS_SUCCESS -> {
                apkPath?.let { File(it).delete() }
                states.update { it + (slug to InstallState.Succeeded(release)) }
            }
            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                states.update { it - slug }
            }
            else -> {
                val friendly = when (status) {
                    PackageInstaller.STATUS_FAILURE_CONFLICT ->
                        "Signature mismatch or version downgrade conflict. Uninstall the existing app first if switching keys or downgrading."
                    PackageInstaller.STATUS_FAILURE_STORAGE ->
                        "Not enough storage space to install this APK."
                    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE ->
                        "This APK is not compatible with this device."
                    PackageInstaller.STATUS_FAILURE_BLOCKED ->
                        "Installation was blocked by the system."
                    else -> message?.takeIf { it.isNotBlank() } ?: "Installation failed (code $status)."
                }
                states.update { it + (slug to InstallState.Failed(release, friendly)) }
            }
        }
    }
}

class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_RESULT) return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val slug = intent.getStringExtra(EXTRA_SLUG) ?: return
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        val apkPath = intent.getStringExtra(EXTRA_APK_PATH)

        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                try {
                    context.startActivity(confirm)
                } catch (e: Exception) {
                    Log.w(LOG, "cannot launch install confirmation: $e")
                    (context.applicationContext as? HubApp)?.store?.installer?.onInstallResult(
                        slug,
                        PackageInstaller.STATUS_FAILURE,
                        "Could not open the Android installer dialog.",
                        apkPath,
                    )
                }
            }
            return
        }

        val app = context.applicationContext as? HubApp ?: return
        app.store.installer.onInstallResult(slug, status, message, apkPath)
        app.store.refreshInstalled()
    }

    companion object {
        const val ACTION_RESULT = "io.twodb.hub.INSTALL_RESULT"
        const val EXTRA_SLUG = "slug"
        const val EXTRA_VERSION = "version"
        const val EXTRA_ASSET = "asset"
        const val EXTRA_APK_PATH = "apk_path"
    }
}
