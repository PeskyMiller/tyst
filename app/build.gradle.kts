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
        versionCode = 36      // must go up by one for every release
        versionName = "1.1.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Don't record the Git commit in the app (META-INF/version-control-info.textproto). How the code
            // was checked out (a merge, a tag, a branch) changed it while the code stayed the same, so a
            // rebuild of 1.1.0 didn't match byte for byte. Without it, the app depends on the code only.
            vcsInfo.include = false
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
