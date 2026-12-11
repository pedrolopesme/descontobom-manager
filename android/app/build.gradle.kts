plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "com.descontobom.manager"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.descontobom.manager"
        minSdk = 26
        targetSdk = 35
        versionCode = System.getenv("SPIDER_VERSION_CODE")?.toIntOrNull() ?: 1
        versionName = System.getenv("SPIDER_VERSION_NAME") ?: "0.1.0"
    }

    val distributionKeystore = System.getenv("SPIDER_KEYSTORE_PATH")
    signingConfigs {
        if (!distributionKeystore.isNullOrBlank()) {
            create("distribution") {
                storeFile = file(distributionKeystore)
                storePassword = System.getenv("SPIDER_KEYSTORE_PASSWORD") ?: error("Senha do keystore ausente")
                keyAlias = System.getenv("SPIDER_KEY_ALIAS") ?: error("Alias de assinatura ausente")
                keyPassword = System.getenv("SPIDER_KEY_PASSWORD") ?: error("Senha da chave ausente")
            }
        }
    }
    buildTypes {
        release {
            signingConfig = if (distributionKeystore.isNullOrBlank()) signingConfigs.getByName("debug") else signingConfigs.getByName("distribution")
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    testOptions { unitTests.isReturnDefaultValues = true }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jsoup:jsoup:1.18.3")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    testImplementation("junit:junit:4.13.2")
}
