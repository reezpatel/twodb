package io.twodb.hub

import android.content.Context
import android.util.Log
import io.twodb.kit.LOG
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

@Serializable
data class ApkRelease(
    val slug: String,
    val version: String,
    val tag: String,
    val assetName: String,
    val downloadUrl: String,
    val sizeBytes: Long,
    val publishedAt: String,
    val notes: String = "",
)

@Serializable
internal data class CachedCatalog(
    val repo: String,
    val etag: String? = null,
    val fetchedAt: Long = 0L,
    val releases: List<ApkRelease> = emptyList(),
)

@Serializable
private data class GhRelease(
    val tag_name: String = "",
    val draft: Boolean = false,
    val prerelease: Boolean = false,
    val published_at: String = "",
    val body: String? = null,
    val assets: List<GhAsset> = emptyList(),
)

@Serializable
private data class GhAsset(
    val name: String = "",
    val size: Long = 0L,
    val browser_download_url: String = "",
    val url: String = "",
)

data class AppEntry(
    val info: KnownApp,
    val installed: InstalledPackage?,
    val releases: List<ApkRelease>,
) {
    val latest: ApkRelease? get() = releases.firstOrNull()
    val installedSemver: Semver? get() = installed?.semver
    val latestSemver: Semver? get() = latest?.let { Semver.parse(it.version) }
    val hasUpdate: Boolean
        get() {
            val ins = installedSemver ?: return false
            val lat = latestSemver ?: return false
            return lat > ins
        }
    val isUpToDate: Boolean
        get() {
            val ins = installedSemver ?: return false
            val lat = latestSemver ?: return false
            return ins >= lat
        }
}

data class ReleasesResult(
    val releases: List<ApkRelease>,
    val fetchedAt: Long,
    val fromCache: Boolean,
    val error: String? = null,
)

class ReleasesClient(private val context: Context) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val cacheFile get() = File(context.filesDir, "releases-cache.json")

    internal fun loadCache(repo: String): CachedCatalog? = try {
        if (!cacheFile.isFile) null
        else json.decodeFromString<CachedCatalog>(cacheFile.readText()).takeIf { it.repo == repo }
    } catch (e: Exception) {
        Log.w(LOG, "releases cache unreadable: $e")
        null
    }

    private fun saveCache(cache: CachedCatalog) = try {
        cacheFile.writeText(json.encodeToString(CachedCatalog.serializer(), cache))
    } catch (e: Exception) {
        Log.w(LOG, "releases cache write failed: $e")
    }

    fun clearCache() {
        cacheFile.delete()
    }

    /** Fetches APK releases from GitHub Releases API, using ETag caching to respect rate limits. */
    suspend fun fetch(repo: String, token: String?, force: Boolean = false): ReleasesResult = withContext(Dispatchers.IO) {
        val cleanRepo = repo.trim().removePrefix("https://github.com/").trim('/')
        val cached = loadCache(cleanRepo)
        try {
            val all = ArrayList<GhRelease>()
            var firstEtag: String? = cached?.etag
            // Fetch up to 2 pages (200 releases) so older apps still surface their latest APK.
            for (page in 1..2) {
                val url = URL("https://api.github.com/repos/$cleanRepo/releases?per_page=100&page=$page")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 20_000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "TwoDB-Hub-Android/${BuildConfig.VERSION_NAME}")
                    if (!token.isNullOrBlank()) setRequestProperty("Authorization", "Bearer ${token.trim()}")
                    if (page == 1 && !force && !cached?.etag.isNullOrBlank()) {
                        setRequestProperty("If-None-Match", cached.etag)
                    }
                }
                val code = try {
                    conn.responseCode
                } finally {
                    // keep stream open until read
                }
                if (page == 1 && code == HttpURLConnection.HTTP_NOT_MODIFIED && cached != null) {
                    conn.disconnect()
                    val updated = cached.copy(fetchedAt = System.currentTimeMillis())
                    saveCache(updated)
                    return@withContext ReleasesResult(updated.releases, updated.fetchedAt, fromCache = true)
                }
                if (code !in 200..299) {
                    val body = try { conn.errorStream?.bufferedReader()?.readText().orEmpty() } catch (_: Exception) { "" }
                    conn.disconnect()
                    val message = when (code) {
                        403, 429 -> "GitHub API rate limit reached. Add a GitHub token in Settings or try again shortly."
                        404 -> "Repository \"$cleanRepo\" was not found on GitHub."
                        else -> "GitHub returned HTTP $code${if (body.isNotBlank()) ": ${body.take(120)}" else ""}"
                    }
                    return@withContext ReleasesResult(
                        releases = cached?.releases.orEmpty(),
                        fetchedAt = cached?.fetchedAt ?: 0L,
                        fromCache = cached != null,
                        error = message,
                    )
                }
                if (page == 1) {
                    firstEtag = conn.getHeaderField("ETag")
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                conn.disconnect()
                val batch = json.decodeFromString<List<GhRelease>>(body)
                all += batch
                if (batch.size < 100) break
            }

            val parsed = parseGitHubReleases(all)
            val now = System.currentTimeMillis()
            saveCache(CachedCatalog(cleanRepo, firstEtag, now, parsed))
            ReleasesResult(parsed, now, fromCache = false)
        } catch (e: Exception) {
            Log.w(LOG, "fetch releases failed: $e")
            ReleasesResult(
                releases = cached?.releases.orEmpty(),
                fetchedAt = cached?.fetchedAt ?: 0L,
                fromCache = cached != null,
                error = e.message ?: "Could not reach GitHub.",
            )
        }
    }

    companion object {
        const val DEFAULT_REPO = "reezpatel/twodb"

        fun parseReleasesJson(rawJson: String): List<ApkRelease> {
            val json = Json { ignoreUnknownKeys = true }
            return parseGitHubReleases(json.decodeFromString<List<GhRelease>>(rawJson))
        }

        private fun parseGitHubReleases(releases: List<GhRelease>): List<ApkRelease> {
            val seen = HashSet<String>()
            val out = ArrayList<ApkRelease>()
            for (rel in releases) {
                if (rel.draft) continue
                for (asset in rel.assets) {
                    if (!asset.name.endsWith(".apk", ignoreCase = true)) continue
                    val parsed = Catalog.parseApkName(asset.name) ?: continue
                    val key = "${parsed.slug}@${parsed.version}"
                    if (!seen.add(key)) continue
                    val download = asset.browser_download_url.ifBlank { asset.url }
                    if (download.isBlank()) continue
                    out += ApkRelease(
                        slug = parsed.slug,
                        version = parsed.version,
                        tag = rel.tag_name,
                        assetName = asset.name,
                        downloadUrl = download,
                        sizeBytes = asset.size,
                        publishedAt = rel.published_at,
                        notes = rel.body.orEmpty().trim(),
                    )
                }
            }
            return out.sortedWith(
                compareByDescending<ApkRelease> { Semver.parse(it.version) }
                    .thenByDescending { it.publishedAt },
            )
        }

        /** Merges known apps, dynamically discovered APK slugs, and installed package info into an ordered catalog. */
        fun buildCatalog(releases: List<ApkRelease>, installed: Map<String, InstalledPackage>): List<AppEntry> {
            val bySlug = releases.groupBy { it.slug }
            val allSlugs = LinkedHashSet<String>().apply {
                Catalog.KNOWN.forEach { add(it.slug) }
                bySlug.keys.forEach { add(it) }
            }
            return allSlugs.map { slug ->
                val info = Catalog.describe(slug)
                val list = bySlug[slug].orEmpty().sortedWith(
                    compareByDescending<ApkRelease> { Semver.parse(it.version) }
                        .thenByDescending { it.publishedAt },
                )
                AppEntry(info, installed[info.packageName], list)
            }.sortedWith(
                compareByDescending<AppEntry> { it.hasUpdate }
                    .thenBy { it.info.order }
                    .thenBy { it.info.name },
            )
        }
    }
}
