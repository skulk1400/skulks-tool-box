# Skulks Tool Box · R8 / ProGuard rules for release builds.
# Capacitor invokes @PluginMethod methods reflectively by name from the WebView bridge.
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    @com.getcapacitor.PluginMethod public *;
}
-keep class ke.skulks.toolbox.MainActivity { *; }
-keep class ke.skulks.toolbox.StbMusicPlugin { *; }
-keep class ke.skulks.toolbox.StbDevicePlugin { *; }
-keepclassmembers class ke.skulks.toolbox.** {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.PermissionCallback private *;
    @com.getcapacitor.annotation.ActivityCallback private *;
    public *;
}
-keep class ke.skulks.toolbox.music.** { *; }

# Media3 ships consumer ProGuard rules; keep explicit service/notification entry points as well.
-keep class androidx.media3.session.MediaSessionService { *; }
-dontwarn androidx.media3.**

# Guava / AndroidX / Media3 compile-time-only annotations and hidden framework reflection targets
# are absent from the runtime boot classpath; R8 full mode otherwise warns on optional metadata.
-dontwarn org.checkerframework.**
-dontwarn javax.annotation.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn com.google.j2objc.annotations.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-dontwarn android.os.SystemProperties

# Keep generic signatures / annotations for bridge & serialization, plus line numbers in crash reports.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,Exceptions,SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
