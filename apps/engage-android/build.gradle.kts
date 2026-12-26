plugins {
    alias(libs.plugins.app) apply false
    alias(libs.plugins.library) apply false
    alias(libs.plugins.compose) apply false
    alias(libs.plugins.serialization) apply false
}
// Built in the folder of the agent or person that builds, so nothing is written beside the sources.
val out = System.getenv("ENGAGE_ANDROID_BUILD")
if (out != null) allprojects { layout.buildDirectory = file("$out/${if (path == ":") "root" else name}") }
