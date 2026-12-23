/**
 * The Android app's Gradle build: the app module, and the shell and widgets
 * modules that Groundwork's sync copies into `shell/` and `widgets/`
 * (`sync.json` at the repository's root), which are never edited here.
 */
pluginManagement {
  repositories {
    google()
    mavenCentral()
    gradlePluginPortal()
  }
}

dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories {
    google()
    mavenCentral()
  }
}

rootProject.name = "kestrel-android"

include(":app", ":shell", ":widgets")
