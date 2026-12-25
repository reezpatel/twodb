plugins {
    id("com.android.application")
    id("dev.flutter.flutter-gradle-plugin")
}

// Flutter's --android-project-arg only reaches the root project; use ANDROID_ABI when present.
val unpackAbi = providers.gradleProperty("unpack-abi").orElse(providers.gradleProperty("ANDROID_ABI")).orElse("arm64-v8a").get()
val nativeTarget = when (unpackAbi) {
    "arm64-v8a" -> "aarch64-linux-android"
    "armeabi-v7a" -> "armv7-linux-androideabi"
    "x86_64" -> "x86_64-linux-android"
    else -> throw GradleException("Unsupported Unpack ABI: $unpackAbi")
}
val rustProject = rootDir.resolve("../../../plugins/unpack/client")
val rustProfile = providers.gradleProperty("unpack-rust-profile").orElse("debug").get()
val cargoCommand = providers.environmentVariable("CARGO").orElse("cargo").get()
val ndkHome = android.ndkDirectory?.absolutePath
    ?: providers.environmentVariable("ANDROID_NDK_ROOT").orNull
    ?: throw GradleException("Android NDK is required to build the real Unpack Rust bridge")

val cargoAndroid by tasks.registering(Exec::class) {
    description = "Builds the real twodb-client JNI bridge for $unpackAbi"
    workingDir = rustProject
    environment("CARGO_TARGET_DIR", rootDir.resolve("build/unpack-rust").absolutePath)
    environment("ANDROID_NDK_ROOT", ndkHome)
    val api = android.defaultConfig.minSdk ?: 24
    val clang = "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/${nativeTarget}${api}-clang"
    environment("CARGO_TARGET_${nativeTarget.uppercase().replace('-', '_')}_LINKER", clang)
    environment("CC_${nativeTarget.replace('-', '_')}", clang)
    environment("AR_${nativeTarget.replace('-', '_')}", "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ar")
    environment("RANLIB_${nativeTarget.replace('-', '_')}", "$ndkHome/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ranlib")
    commandLine(cargoCommand, "build", "--target", nativeTarget)
    if (rustProfile == "release") args("--release")
}

val copyNative by tasks.registering(Copy::class) {
    dependsOn(cargoAndroid)
    from(rootDir.resolve("build/unpack-rust/$nativeTarget/$rustProfile/libunpack_client.so"))
    into(layout.projectDirectory.dir("src/main/jniLibs/$unpackAbi"))
    rename { "libunpack_client.so" }
}

android {
    namespace = "io.twodb.unpack"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "io.twodb.unpack"
        minSdk = 24
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        ndk { abiFilters += unpackAbi }
    }

    buildTypes {
        release {
            // A public release must provide its own signing configuration.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

afterEvaluate {
    tasks.matching { it.name.startsWith("assemble") || it.name == "packageDebug" || it.name == "packageRelease" || it.name.startsWith("merge") && it.name.endsWith("JniLibFolders") }
        .configureEach { dependsOn(copyNative) }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
