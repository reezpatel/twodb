pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        mavenCentral()
    }
    versionCatalogs {
        // All native apps use the same versions.
        create("libs") { from(files("../android-kit/libs.versions.toml")) }
    }
}
rootProject.name = "engage-android"
include(":app", ":kit")
project(":kit").projectDir = file("../android-kit")
