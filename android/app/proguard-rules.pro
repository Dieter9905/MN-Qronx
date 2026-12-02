# Retrofit/Gson models are accessed reflectively.
-keep class vn.mnqronx.app.data.model.** { *; }
-keepattributes Signature
-keepattributes *Annotation*
-dontwarn okhttp3.**
-dontwarn okio.**
