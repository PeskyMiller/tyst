plugins {
    id("com.android.application")
}

android {
    namespace = "io.github.peskymiller.tyst"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.peskymiller.tyst"
        minSdk = 26          // Android 8.0 and newer
        targetSdk = 36
        versionCode = 32      // must go up by one for every release
        versionName = "1.0.0-rc1"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    // Don't embed Google's encrypted dependency report in the app. Open-source app stores like F-Droid
    // ask for this, because nobody but Google can read it.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
}

// Tyst has no library dependencies on purpose: only Android itself and the Kotlin standard library.
