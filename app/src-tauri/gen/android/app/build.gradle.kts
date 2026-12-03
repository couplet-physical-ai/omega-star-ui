import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

val releaseSigningPropertiesPath = System.getenv("ANDROID_KEYSTORE_PROPERTIES")
val releaseSigningPropertiesFile = releaseSigningPropertiesPath
    ?.takeIf { it.isNotBlank() }
    ?.let { file(it) }
val releaseSigningProperties = Properties().apply {
    releaseSigningPropertiesFile?.let { propertiesFile ->
        require(propertiesFile.isFile) {
            "ANDROID_KEYSTORE_PROPERTIES is not a file: ${propertiesFile.absolutePath}"
        }
        propertiesFile.inputStream().use { load(it) }
    }
}
val releaseTaskRequested = gradle.startParameter.taskNames.any { task ->
    task.contains("release", ignoreCase = true) ||
        task.equals("assemble", ignoreCase = true) ||
        task.equals("bundle", ignoreCase = true) ||
        task.equals("build", ignoreCase = true)
}
if (releaseTaskRequested) {
    require(releaseSigningPropertiesFile != null) {
        "Set ANDROID_KEYSTORE_PROPERTIES to sign Android release builds."
    }
    listOf("storeFile", "storePassword", "keyAlias", "keyPassword").forEach { key ->
        require(!releaseSigningProperties.getProperty(key).isNullOrBlank()) {
            "$key is missing from ANDROID_KEYSTORE_PROPERTIES"
        }
    }
}

android {
    compileSdk = 37
    namespace = "com.exowatt.omegastar"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.exowatt.omegastar"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        ndk {
            abiFilters += "arm64-v8a"
        }
    }
    signingConfigs {
        create("release") {
            if (releaseSigningPropertiesFile != null) {
                storeFile = project.file(releaseSigningProperties.getProperty("storeFile"))
                storePassword = releaseSigningProperties.getProperty("storePassword")
                keyAlias = releaseSigningProperties.getProperty("keyAlias")
                keyPassword = releaseSigningProperties.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            if (releaseSigningPropertiesFile != null) {
                signingConfig = signingConfigs.getByName("release")
            }
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
