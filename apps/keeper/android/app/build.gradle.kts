plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// The real encrypted Keeper client is built for the selected device ABI.
val keeperAbi = providers.gradleProperty("keeper-abi").orElse(providers.gradleProperty("ANDROID_ABI")).orElse("arm64-v8a").get()
val nativeTarget = when (keeperAbi) {
    "arm64-v8a" -> "aarch64-linux-android"
    "armeabi-v7a" -> "armv7-linux-androideabi"
    "x86_64" -> "x86_64-linux-android"
    else -> throw GradleException("Unsupported Keeper ABI: $keeperAbi")
}
val rustProject = rootDir.resolve("../../../plugins/keeper/client")
val rustProfile = providers.gradleProperty("keeper-rust-profile").orElse("debug").get()
val cargoCommand = providers.environmentVariable("CARGO").orElse("cargo").get()
val ndkHome = android.ndkDirectory?.absolutePath ?: providers.environmentVariable("ANDROID_NDK_ROOT").orNull
    ?: throw GradleException("Android NDK is required for the real Keeper bridge")

val cargoAndroid by tasks.registering(Exec::class) {
    workingDir = rustProject
    environment("CARGO_TARGET_DIR", rootDir.resolve("build/keeper-rust").absolutePath)
    environment("ANDROID_NDK_ROOT", ndkHome)
    val api = android.defaultConfig.minSdk ?: 24
    val clang = "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/${nativeTarget}${api}-clang"
    environment("CARGO_TARGET_${nativeTarget.uppercase().replace('-', '_')}_LINKER", clang)
    environment("CC_${nativeTarget.replace('-', '_')}", clang)
    environment("AR_${nativeTarget.replace('-', '_')}", "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ar")
    environment("RANLIB_${nativeTarget.replace('-', '_')}", "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ranlib")
    // OpenSSL's Android Makefile uses the unprefixed CC/AR/RANLIB values.
    environment("CC", clang)
    environment("AR", "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ar")
    environment("RANLIB", "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ranlib")
    // Keep Cargo's complete host PATH. Gradle may otherwise remove shell and
    // compiler executables needed by aws-lc/openssl on a Nix-based build host.
    environment("PATH", "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin:${System.getenv("PATH") ?: providers.environmentVariable("PATH").orElse("")}")
    commandLine(cargoCommand, "build", "--target", nativeTarget)
    if (rustProfile == "release") args("--release")
}
val copyNative by tasks.registering(Copy::class) {
    dependsOn(cargoAndroid)
    from(rootDir.resolve("build/keeper-rust/$nativeTarget/$rustProfile/libkeeper_client.so"))
    into(layout.projectDirectory.dir("src/main/jniLibs/$keeperAbi"))
}

android {
    namespace = "io.twodb.keeper"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "io.twodb.keeper"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        ndk { abiFilters += keeperAbi }
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = providers.environmentVariable("KEEPER_VERSION_CODE").orNull?.toIntOrNull() ?: flutter.versionCode
        versionName = flutter.versionName
    }

    buildTypes {
        release {
            // The release workflow signs the aligned APK with the protected Android key.
            isMinifyEnabled = false
            isShrinkResources = false
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

afterEvaluate {
    tasks.matching { it.name.startsWith("assemble") || it.name == "packageDebug" || it.name == "packageRelease" || it.name.startsWith("merge") && it.name.endsWith("JniLibFolders") }
        .configureEach { dependsOn(copyNative) }
}
