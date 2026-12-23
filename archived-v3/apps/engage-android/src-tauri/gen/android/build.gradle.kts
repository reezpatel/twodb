buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.5.2")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.2.10")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

tasks.register("clean").configure {
    delete("build")
}

// NixOS: the Android SDK is a read-only nix-store path, so AGP must not try to auto-install its
// default build-tools / NDK. Pin every Android module (app + Tauri plugin modules, which don't set
// these themselves) to the versions the SDK ships (see infra android.nix).
subprojects {
    afterEvaluate {
        extensions.findByType(com.android.build.gradle.BaseExtension::class.java)?.apply {
            buildToolsVersion = "37.0.0"
            ndkVersion = "30.0.16248370"
        }
    }
}
