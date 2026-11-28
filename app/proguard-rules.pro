# The shrinker removes code it thinks is unused. The page calls these methods from JavaScript,
# which the shrinker can't see, so keep them.
-keepattributes *Annotation*
-keepclassmembers class io.github.peskymiller.tyst.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
