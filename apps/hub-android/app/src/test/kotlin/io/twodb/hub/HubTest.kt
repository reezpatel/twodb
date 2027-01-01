package io.twodb.hub

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import io.twodb.kit.HubAuth
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class HubTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun semverOrderingHandlesMultiDigitPatchAndPreRelease() {
        val v109 = Semver.parse("2.0.109")!!
        val v110 = Semver.parse("2.0.110")!!
        val v99 = Semver.parse("2.0.99")!!
        val v110Rc = Semver.parse("2.0.110-rc1")!!
        assertTrue(v99 < v109)
        assertTrue(v109 < v110)
        assertTrue(v110Rc < v110)
        assertEquals(v110, Semver.parse("v2.0.110"))
    }

    @Test
    fun apkAssetNamesParseForAllTwoDbApps() {
        assertEquals(ParsedApk("cord", "2.0.109"), Catalog.parseApkName("cord-2.0.109.apk"))
        assertEquals(ParsedApk("keeper", "2.0.110"), Catalog.parseApkName("keeper-2.0.110.apk"))
        assertEquals(ParsedApk("hub", "2.0.111"), Catalog.parseApkName("hub-2.0.111.apk"))
        assertEquals(ParsedApk("hub", "2.0.111"), Catalog.parseApkName("twodb-hub-2.0.111.apk"))
        assertEquals(ParsedApk("membrain", "2.1.0-beta.1"), Catalog.parseApkName("membrain-2.1.0-beta.1.apk"))
        assertNull(Catalog.parseApkName("twodb-worker-2.0.110-x86_64-linux.tar.gz"))
    }

    @Test
    fun releasesJsonGroupsDeduplicatesAndDetectsUpdates() {
        val raw = """
            [
              {
                "tag_name": "v2.0.110",
                "draft": false,
                "published_at": "2027-01-01T03:25:11Z",
                "assets": [
                  {"name": "keeper-2.0.110.apk", "size": 21785194, "browser_download_url": "https://example.test/keeper-2.0.110.apk"}
                ]
              },
              {
                "tag_name": "v2.0.109",
                "draft": false,
                "published_at": "2026-12-31T22:52:29Z",
                "assets": [
                  {"name": "keeper-2.0.109.apk", "size": 21785138, "browser_download_url": "https://example.test/keeper-2.0.109.apk"},
                  {"name": "cord-2.0.109.apk", "size": 17450229, "browser_download_url": "https://example.test/cord-2.0.109.apk"}
                ]
              },
              {
                "tag_name": "v9.9.9",
                "draft": true,
                "published_at": "2027-01-02T00:00:00Z",
                "assets": [
                  {"name": "cord-9.9.9.apk", "size": 100, "browser_download_url": "https://example.test/cord-9.9.9.apk"}
                ]
              }
            ]
        """.trimIndent()

        val releases = ReleasesClient.parseReleasesJson(raw)
        assertEquals(3, releases.size)
        val installed = mapOf(
            "io.twodb.keeper" to InstalledPackage("io.twodb.keeper", "2.0.109", 2000109, null, true),
            "io.twodb.cord" to InstalledPackage("io.twodb.cord", "2.0.109", 2000109, null, true),
        )
        val catalog = ReleasesClient.buildCatalog(releases, installed)
        val keeper = catalog.first { it.info.slug == "keeper" }
        val cord = catalog.first { it.info.slug == "cord" }

        assertTrue("keeper has 2.0.109 -> 2.0.110 update", keeper.hasUpdate)
        assertEquals("2.0.110", keeper.latest?.version)
        assertEquals(2, keeper.releases.size)
        assertFalse("cord is up to date", cord.hasUpdate)
        assertTrue(cord.isUpToDate)
        assertEquals("updates float to top", "keeper", catalog.first().info.slug)
    }

    @Test
    fun authProviderPublishesNonSecretMetadata() {
        val sample = listOf(
            SharedAccountMeta(
                id = "home-1",
                server = "https://app.twodb.io",
                user = "user-1",
                userName = "Reez",
                workspace = "ws-1",
                workspaceName = "Personal",
                active = true,
            ),
        )
        SharedAccountsStore.save(context, sample)
        val provider = Robolectric.setupContentProvider(HubAuthProvider::class.java, HubAuthProvider.AUTHORITY)
        provider.query(HubAuthProvider.ACCOUNTS_URI, null, null, null, null)!!.use { c ->
            assertEquals(1, c.count)
            assertTrue(c.moveToFirst())
            assertEquals("https://app.twodb.io", c.getString(c.getColumnIndexOrThrow("server")))
            assertEquals("Reez", c.getString(c.getColumnIndexOrThrow("user_name")))
            assertEquals("Personal", c.getString(c.getColumnIndexOrThrow("workspace_name")))
            assertEquals(1, c.getInt(c.getColumnIndexOrThrow("active")))
        }
        assertEquals("io.twodb.hub", HubAuth.HUB_PACKAGE)
    }

    @Test
    fun serverNormalizationHandlesBareHostsAndTrailingSlashes() {
        assertEquals("https://app.twodb.io", HubStore.normalizeServer("app.twodb.io"))
        assertEquals("https://app.twodb.io", HubStore.normalizeServer("HTTPS://APP.TWODB.IO/"))
        assertEquals("http://localhost:8080", HubStore.normalizeServer("http://localhost:8080/"))
    }
}
