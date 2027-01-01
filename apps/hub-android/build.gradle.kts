plugins {
    alias(libs.plugins.app) apply false
    alias(libs.plugins.library) apply false
    alias(libs.plugins.compose) apply false
    alias(libs.plugins.serialization) apply false
}
val out = System.getenv("HUB_ANDROID_BUILD")
if (out != null) allprojects { layout.buildDirectory = file("$out/${if (path == ":") "root" else name}") }
