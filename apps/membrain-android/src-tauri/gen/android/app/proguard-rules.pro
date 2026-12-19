# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
# Rust (JNI) calls these by name; R8 cannot see that.
-keep class io.twodb.engage.EngageNative { *; }
-keep class io.twodb.engage.NativeBridge { *; }
-keep class io.twodb.engage.MainActivity { *; }
-keepclasseswithmembernames class * { native <methods>; }

# WorkManager (SMS upload queue) builds its Room database by reflection; R8 otherwise drops the
# generated no-arg constructor and the app crashes at startup (androidx.startup InitializationProvider).
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class * extends androidx.work.ListenableWorker { <init>(android.content.Context, androidx.work.WorkerParameters); }
-keep class io.twodb.engage.SmsUploader$UploadWorker { *; }
