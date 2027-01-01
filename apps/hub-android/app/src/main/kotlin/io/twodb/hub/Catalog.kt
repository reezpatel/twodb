package io.twodb.hub

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Drawable
import android.os.Build

/** Metadata for a known TwoDB Android app. */
data class KnownApp(
    val slug: String,
    val name: String,
    val packageName: String,
    val summary: String,
    val order: Int,
)

/** Semver-ish version parser for comparing `2.0.109` vs `2.0.110`. */
data class Semver(
    val major: Int,
    val minor: Int,
    val patch: Int,
    val pre: String = "",
    val raw: String,
) : Comparable<Semver> {
    override fun compareTo(other: Semver): Int {
        compareValuesBy(this, other, { it.major }, { it.minor }, { it.patch }).let { if (it != 0) return it }
        return when {
            pre.isEmpty() && other.pre.isEmpty() -> 0
            pre.isEmpty() -> 1
            other.pre.isEmpty() -> -1
            else -> pre.compareTo(other.pre)
        }
    }

    companion object {
        private val PATTERN = Regex("""^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+](.+))?$""")
        fun parse(text: String?): Semver? {
            val s = text?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            val m = PATTERN.matchEntire(s) ?: return null
            return Semver(
                major = m.groupValues[1].toIntOrNull() ?: return null,
                minor = m.groupValues[2].toIntOrNull() ?: 0,
                patch = m.groupValues[3].toIntOrNull() ?: 0,
                pre = m.groupValues[4],
                raw = s.removePrefix("v"),
            )
        }
    }
}

/** What is currently installed on this phone for one package. */
data class InstalledPackage(
    val packageName: String,
    val versionName: String,
    val versionCode: Long,
    val icon: Drawable?,
    val canLaunch: Boolean,
) {
    val semver: Semver? get() = Semver.parse(versionName)
}

/** Parsed APK asset name such as `cord-2.0.109.apk` or `twodb-hub-2.0.111.apk`. */
data class ParsedApk(val slug: String, val version: String)

object Catalog {
    val KNOWN: List<KnownApp> = listOf(
        KnownApp("hub", "TwoDB Hub", "io.twodb.hub", "Shared sign-in and APK release manager", 0),
        KnownApp("cord", "Cord", "io.twodb.cord", "Encrypted chat, voice & video calls", 1),
        KnownApp("engage", "Engage", "io.twodb.engage", "Mail, calendar, contacts & SMS", 2),
        KnownApp("decode", "Decode", "io.twodb.decode", "AI coding agents & remote machines", 3),
        KnownApp("keeper", "Keeper", "io.twodb.keeper", "Bookmarks, clippings & notes", 4),
        KnownApp("membrain", "Membrain", "io.twodb.membrain", "Memory, recall & daily glance", 5),
        KnownApp("twodrive", "TwoDrive", "io.twodb.twodrive", "Cloud files, shares & mounts", 6),
        KnownApp("fincal", "Fincal", "io.twodb.fincal", "Personal finance & budgets", 7),
        KnownApp("unpack", "Unpack", "io.twodb.unpack", "Inventory, containers & packing", 8),
    )

    private val BY_SLUG = KNOWN.associateBy { it.slug }

    fun describe(slug: String): KnownApp = BY_SLUG[slug] ?: KnownApp(
        slug = slug,
        name = slug.replaceFirstChar { it.uppercase() },
        packageName = "io.twodb.$slug",
        summary = "TwoDB Android app",
        order = 100,
    )

    private val APK_PATTERN = Regex("""^([a-z0-9][a-z0-9_-]*?)-v?(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9._-]+)?)\.apk$""", RegexOption.IGNORE_CASE)

    /** Extracts `(slug, version)` from an APK filename, normalizing `twodb-hub` -> `hub`. */
    fun parseApkName(filename: String): ParsedApk? {
        val m = APK_PATTERN.matchEntire(filename.trim()) ?: return null
        val rawSlug = m.groupValues[1].lowercase().removePrefix("twodb-").removeSuffix("-android")
        val slug = if (rawSlug.isEmpty()) "hub" else rawSlug
        return ParsedApk(slug, m.groupValues[2])
    }

    /** Inspects the installed package state for a list of package names. */
    fun scanInstalled(context: Context, packageNames: Collection<String>): Map<String, InstalledPackage> {
        val pm = context.packageManager
        val out = LinkedHashMap<String, InstalledPackage>()
        for (pkg in packageNames) {
            val info = try {
                if (Build.VERSION.SDK_INT >= 33) {
                    pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
                } else {
                    @Suppress("DEPRECATION")
                    pm.getPackageInfo(pkg, 0)
                }
            } catch (_: PackageManager.NameNotFoundException) {
                continue
            } catch (_: Exception) {
                continue
            }
            val icon = try { pm.getApplicationIcon(pkg) } catch (_: Exception) { null }
            val launchable = pm.getLaunchIntentForPackage(pkg) != null
            out[pkg] = InstalledPackage(
                packageName = pkg,
                versionName = info.versionName.orEmpty(),
                versionCode = info.longVersionCode,
                icon = icon,
                canLaunch = launchable,
            )
        }
        return out
    }

    fun launchIntent(context: Context, packageName: String): Intent? =
        context.packageManager.getLaunchIntentForPackage(packageName)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
}
