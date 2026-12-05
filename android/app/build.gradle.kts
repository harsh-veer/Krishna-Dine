import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val siteUrl = (project.findProperty("kdSiteUrl") as String? ?: "https://krishna-dine.vercel.app").trimEnd('/')

// Signing: every build must use the SAME key, or phones refuse to install an update over the old
// app. The key below is kept in this folder. Optionally replace it with your own via environment
// variables (used by the GitHub build): KD_KEYSTORE_FILE, KD_KEYSTORE_PASSWORD, KD_KEY_ALIAS, KD_KEY_PASSWORD.
val keystoreFile = System.getenv("KD_KEYSTORE_FILE")?.takeIf { it.isNotBlank() }?.let { file(it) }
    ?: file("krishna-dine-staff.keystore")

android {
    namespace = "com.krishnadine.staff"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.krishnadine.staff"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "SITE_URL", "\"$siteUrl\"")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        create("staff") {
            storeFile = keystoreFile
            storePassword = System.getenv("KD_KEYSTORE_PASSWORD")?.takeIf { it.isNotBlank() } ?: "krishnadine"
            keyAlias = System.getenv("KD_KEY_ALIAS")?.takeIf { it.isNotBlank() } ?: "kdstaff"
            keyPassword = System.getenv("KD_KEY_PASSWORD")?.takeIf { it.isNotBlank() } ?: "krishnadine"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("staff")
        }
        debug {
            signingConfig = signingConfigs.getByName("staff")
        }
    }

    // This app is installed directly on staff phones, not from the Play Store, so Play-Store
    // release checks (e.g. "target SDK too old for Play") must not stop the APK from being built.
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    // Firebase settings are NOT built into the app: the app fetches them from the Krishna Dine
    // server, so the same APK works once the owner adds the Firebase files on Render.
    implementation(platform("com.google.firebase:firebase-bom:34.0.0"))
    implementation("com.google.firebase:firebase-messaging")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
}
