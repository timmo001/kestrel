/**
 * Home screen widgets on the shell. Apps include this module as the sync
 * copies it, subclass `ShellWidgetProvider` and `WidgetSetup`, and declare
 * both in their own manifest. It adds one dependency to the shell's,
 * RecyclerView, for reordering on the setup screen.
 */
plugins { id("com.android.library") }

android {
  namespace = "dev.timmo.groundwork.widgets"
  compileSdk { version = release(37) { minorApiLevel = 2 } }
  buildToolsVersion = "37.0.0"

  defaultConfig { minSdk = 34 }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  lint { warningsAsErrors = false }

  testOptions { unitTests.isIncludeAndroidResources = true }
}

dependencies {
  api(project(":shell"))
  implementation("androidx.recyclerview:recyclerview:1.4.0")
  testImplementation("junit:junit:4.13.2")
  testImplementation("org.robolectric:robolectric:4.18.1")
}
