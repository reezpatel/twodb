plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.compose)
    alias(libs.plugins.serialization)
}
android {
    namespace = "io.twodb.kit"
    compileSdk = 37
    buildToolsVersion = "37.0.0"
    defaultConfig {
        minSdk = 29
        consumerProguardFiles("keep.pro")
    }
    buildFeatures { compose = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets["test"].kotlin.directories += "testing"
    testOptions.unitTests.isIncludeAndroidResources = true
    lint {
        abortOnError = true
        warningsAsErrors = false
    }
}
kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 } }
dependencies {
    api(platform(libs.compose.bom))
    api(libs.compose.ui)
    api(libs.compose.foundation)
    api(libs.compose.material3)
    api(libs.activity.compose)
    api(libs.lifecycle.compose)
    api(libs.lifecycle.viewmodel)
    api(libs.lifecycle.process)
    api(libs.core)
    api(libs.coroutines)
    api(libs.serialization)
    api(libs.work)
    implementation(libs.browser)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.test.core)
    testImplementation(libs.compose.test)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.work.testing)
    debugImplementation(libs.compose.test.manifest)
}
