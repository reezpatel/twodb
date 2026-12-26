import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.app)
    alias(libs.plugins.compose)
    alias(libs.plugins.serialization)
}

// `-Pabis=arm64-v8a,x86_64` builds for the emulator too.
val abis = providers.gradleProperty("abis").getOrElse("arm64-v8a").split(",")
val number = providers.gradleProperty("versionCode").getOrElse("1").toInt()
val named = providers.gradleProperty("versionName").getOrElse("0.1.0")

android {
    namespace = "io.twodb.cord"
    compileSdk = 37
    buildToolsVersion = "37.0.0"
    ndkVersion = "30.0.16248370"
    defaultConfig {
        applicationId = "io.twodb.cord"
        minSdk = 29
        targetSdk = 37
        versionCode = number
        versionName = named
        ndk { abiFilters += abis }
    }
    // Only given when a release is made, never in a file here.
    val keys = System.getenv("CORD_KEYSTORE")
    if (keys != null) signingConfigs.create("release") {
        storeFile = file(keys)
        storePassword = System.getenv("CORD_KEYSTORE_PASSWORD")
        keyAlias = System.getenv("CORD_KEY_ALIAS")
        keyPassword = System.getenv("CORD_KEY_PASSWORD")
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            if (keys != null) signingConfig = signingConfigs["release"]
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets["main"].kotlin.directories += "../../android-kit/bridge"
    sourceSets["test"].kotlin.directories += "../../android-kit/testing"
    testOptions.unitTests.isIncludeAndroidResources = true
    lint {
        abortOnError = true
        checkDependencies = true
    }
}
kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
        // The versions are fixed, so nothing of it changes by itself.
        optIn.addAll("androidx.compose.foundation.ExperimentalFoundationApi", "androidx.compose.material3.ExperimentalMaterial3Api", "androidx.compose.foundation.layout.ExperimentalLayoutApi")
    }
}

/** Builds the Rust library of the app. Cargo itself knows whether something has changed. */
abstract class BuildRust : DefaultTask() {
    @get:Input abstract val abis: ListProperty<String>
    @get:Input abstract val release: Property<Boolean>
    @get:Internal abstract val crate: DirectoryProperty
    @get:Internal abstract val sdk: DirectoryProperty
    @get:Internal abstract val ndk: DirectoryProperty
    @get:OutputDirectory abstract val out: DirectoryProperty
    @get:Inject abstract val exec: ExecOperations

    @TaskAction fun build() {
        out.get().asFile.deleteRecursively()
        val each = abis.get().flatMap { listOf("-t", it) }
        exec.exec {
            workingDir = crate.get().asFile
            environment("ANDROID_NDK_HOME", ndk.get().asFile.path)
            environment("ANDROID_HOME", sdk.get().asFile.path)
            // 29: the oldest phone. Without it, the library may need what newer ones have.
            commandLine(listOf("cargo", "ndk") + each + listOf("--platform", "29", "-o", out.get().asFile.path, "build") + if (release.get()) listOf("--release") else listOf())
        }
    }
}
/** Writes the Kotlin side of the bridge. */
abstract class WriteBridge : DefaultTask() {
    @get:Internal abstract val crate: DirectoryProperty
    @get:OutputDirectory abstract val out: DirectoryProperty
    @get:Inject abstract val exec: ExecOperations

    @TaskAction fun write() {
        out.get().asFile.deleteRecursively()
        exec.exec {
            workingDir = crate.get().asFile
            commandLine("cargo", "run", "--quiet", "--features", "bindgen", "--bin", "bindgen", "--", "bindings", "src:cord-android", out.get().asFile.path)
        }
    }
}
val rustFolder = layout.projectDirectory.dir("../rust")
androidComponents {
    onVariants { v ->
        val name = v.name.replaceFirstChar { it.uppercase() }
        val rust = tasks.register<BuildRust>("buildRust$name") {
            abis = project.provider { android.defaultConfig.ndk.abiFilters.toList() }
            // Without optimizing, the library is ten times larger and slow.
            release = true
            crate = rustFolder
            sdk = androidComponents.sdkComponents.sdkDirectory
            ndk = androidComponents.sdkComponents.ndkDirectory
            outputs.upToDateWhen { false }
        }
        v.sources.jniLibs?.addGeneratedSourceDirectory(rust, BuildRust::out)
        val bridge = tasks.register<WriteBridge>("writeBridge$name") {
            crate = rustFolder
            outputs.upToDateWhen { false }
        }
        v.sources.kotlin?.addGeneratedSourceDirectory(bridge, WriteBridge::out)
    }
}

dependencies {
    implementation(project(":kit"))
    implementation(libs.commonmark)
    implementation(libs.commonmark.strike)
    implementation(libs.commonmark.autolink)
    implementation(libs.media3.transformer)
    implementation(libs.media3.effect)
    implementation(libs.media3.common)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.test.core)
    testImplementation(libs.compose.test)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.work.testing)
    debugImplementation(libs.compose.test.manifest)
}
