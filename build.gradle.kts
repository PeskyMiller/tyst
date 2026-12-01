// The version of Android's build plugin used for the whole project. Since version 9 it builds
// Kotlin itself, so there's no separate Kotlin plugin.
plugins {
    id("com.android.application") version "9.5.3" apply false
}
