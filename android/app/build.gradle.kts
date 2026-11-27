import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Flutter provides -Ptarget for both run and build. Native resources must select the
// same Firebase registration without changing the application ID or requiring a flavor.
val dartTarget = providers.gradleProperty("target").orElse("lib/main.dart").get().substringAfterLast('/')
val firebaseEnvironment = if (dartTarget == "main_prod.dart") "prod" else "dev"
val expectedProjectId = "hauau-$firebaseEnvironment"
val androidPackage = "com.example.sunriza26"
val sdkFile = if (firebaseEnvironment == "prod") file("src/prod/google-services.json") else file("google-services.json")
val sdk = JsonSlurper().parse(sdkFile) as Map<*, *>
val projectInfo = sdk["project_info"] as Map<*, *>
check(projectInfo["project_id"] == expectedProjectId) { "Firebase project does not match the Dart entry point" }
val client = (sdk["client"] as List<*>).filterIsInstance<Map<*, *>>().single { row ->
    val info = row["client_info"] as Map<*, *>
    (info["android_client_info"] as Map<*, *>)["package_name"] == androidPackage
}
val clientInfo = client["client_info"] as Map<*, *>
val publicApiKey = (client["api_key"] as List<*>).filterIsInstance<Map<*, *>>().first()["current_key"] as String
val registeredWebClient = (client["oauth_client"] as? List<*>)?.filterIsInstance<Map<*, *>>()
    ?.firstOrNull { it["client_type"] == 3 }?.get("client_id") as? String
val oauthSetting = "HAUAU_ANDROID_" + firebaseEnvironment.uppercase() + "_WEB_CLIENT_ID"
val oauthClient = registeredWebClient ?: providers.gradleProperty(oauthSetting)
    .orElse(providers.environmentVariable(oauthSetting)).orNull
if (oauthClient != null) {
    val sender = projectInfo["project_number"].toString()
    check(oauthClient.matches(Regex(Regex.escape(sender) + "-[a-zA-Z0-9_-]+\\.apps\\.googleusercontent\\.com"))) {
        "Google Sign-In web client ID belongs to the wrong Firebase registration"
    }
}
val registeredApps = JsonSlurper().parse(rootProject.file("../firebase.json")) as Map<*, *>
val flutterPlatforms = ((registeredApps["flutter"] as Map<*, *>)["platforms"] as Map<*, *>)["dart"] as Map<*, *>
val optionsPath = if (firebaseEnvironment == "prod") "lib/firebase_options_hauau_prod.dart" else "lib/firebase_options_dev.dart"
val registered = (flutterPlatforms[optionsPath] as Map<*, *>)["configurations"] as Map<*, *>
check(clientInfo["mobilesdk_app_id"] == registered["android"]) { "Firebase Android app ID does not match the selected registration" }

fun signingInput(name: String): String? =
    providers.gradleProperty(name).orElse(providers.environmentVariable(name)).orNull?.takeIf { it.isNotBlank() }

val releaseKeystore = signingInput("HAUAU_ANDROID_KEYSTORE")
val releaseStorePassword = signingInput("HAUAU_ANDROID_STORE_PASSWORD")
val releaseKeyAlias = signingInput("HAUAU_ANDROID_KEY_ALIAS")
val releaseKeyPassword = signingInput("HAUAU_ANDROID_KEY_PASSWORD")

android {
    namespace = "com.example.sunriza26"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_11.toString()
    }

    defaultConfig {
        applicationId = androidPackage
        // Standard FirebaseInitProvider and Google Sign-In resource names.
        resValue("string", "google_app_id", clientInfo["mobilesdk_app_id"] as String)
        resValue("string", "gcm_defaultSenderId", projectInfo["project_number"] as String)
        resValue("string", "project_id", expectedProjectId)
        resValue("string", "google_api_key", publicApiKey)
        resValue("string", "google_crash_reporting_api_key", publicApiKey)
        (projectInfo["storage_bucket"] as? String)?.let { resValue("string", "google_storage_bucket", it) }
        (projectInfo["firebase_url"] as? String)?.let { resValue("string", "firebase_database_url", it) }
        oauthClient?.let { resValue("string", "default_web_client_id", it) }
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        create("release") {
            storeFile = releaseKeystore?.let { file(it) }
            storePassword = releaseStorePassword
            keyAlias = releaseKeyAlias
            keyPassword = releaseKeyPassword
        }
    }
    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("release")
        }
    }
}

flutter {
    source = "../.."
}

tasks.configureEach {
    if (name in setOf("validateSigningRelease", "packageRelease", "signReleaseBundle")) {
        doFirst {
            check(oauthClient != null) {
                "Android release Google Sign-In requires the matching official SDK OAuth web client or $oauthSetting"
            }
            check(listOf(releaseKeystore, releaseStorePassword, releaseKeyAlias, releaseKeyPassword).all { it != null }) {
                "Android release signing requires HAUAU_ANDROID_KEYSTORE, HAUAU_ANDROID_STORE_PASSWORD, HAUAU_ANDROID_KEY_ALIAS and HAUAU_ANDROID_KEY_PASSWORD"
            }
        }
    }
}
