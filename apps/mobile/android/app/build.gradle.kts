plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/** Номер сборки растёт с каждой сборкой: телефон ставит поверх только более новую версию. */
val build = (System.getenv("BUILD_NUMBER") ?: "1").toInt()
val keystore = System.getenv("ANDROID_KEYSTORE_FILE")?.takeIf { it.isNotBlank() }

android {
    namespace = "am.marketpro.pos"
    compileSdk = 36

    defaultConfig {
        applicationId = "am.marketpro.pos"
        minSdk = 24
        targetSdk = 36
        versionCode = build
        versionName = "0.1.$build"
        // телефонов на 32-битном x86 больше нет, x86_64 нужен хромбукам и проверке на эмуляторе
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
    }

    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = "marketpro"
                keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        // проверочная сборка сжата так же, как боевая: на эмуляторе видно, что ничего нужного не выброшено
        debug {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    // собранная касса: npm run build --workspace @marketpro/mobile
    sourceSets["main"].assets.srcDir("../../dist")

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlin { jvmToolchain(17) }
    buildFeatures { buildConfig = true }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.webkit:webkit:1.14.0")
    // свой SQLite: на старых телефонах системный не знает ON CONFLICT DO UPDATE
    implementation("androidx.sqlite:sqlite-bundled:2.6.2")
}
