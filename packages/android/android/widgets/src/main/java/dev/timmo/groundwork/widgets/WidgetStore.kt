/**
 * What each widget shows and its last content. The choice and content are
 * kept in preferences, and pictures in a folder that's left out of backups.
 */
package dev.timmo.groundwork.widgets

import android.content.Context
import android.content.SharedPreferences
import java.io.File
import org.json.JSONArray

/** What a widget shows: everything there is, or the ids picked. */
sealed interface WidgetChoice {
  /** Everything, including items added later. */
  data object All : WidgetChoice

  /** Only these, so a new item doesn't join by itself. One item is one id. */
  data class Picked(val ids: List<String>) : WidgetChoice

  /** The chosen [items], in their own order. */
  fun <T> from(items: List<T>, id: (T) -> String): List<T> =
    when (this) {
      All -> items
      is Picked -> items.filter { id(it) in ids }
    }
}

/** How a widget's last load ended. */
enum class WidgetStatus { NeverLoaded, Ready, Offline, SignedOut, Empty, Gone }

/** What an app's `load` found. */
sealed interface WidgetLoad {
  /** The content to show and keep, in whatever form `render` reads. */
  data class Ready(val content: String) : WidgetLoad

  /** No answer: the last content stays. */
  data object Offline : WidgetLoad

  data object SignedOut : WidgetLoad

  /** There's nothing to show. */
  data object Empty : WidgetLoad

  /** The chosen item isn't there any more. */
  data object Gone : WidgetLoad
}

internal data class WidgetState(
  val choice: WidgetChoice?,
  val status: WidgetStatus,
  val content: String?,
  val loadedAt: Long,
  val loading: Boolean,
)

/** What one load started from, to tell whether it's still wanted when it ends. */
internal data class WidgetTicket(val asked: Int, val choice: WidgetChoice?)

internal enum class WidgetFinish {
  Done,
  /** Something asked again while it loaded, so load once more. */
  Again,
  /** The widget was removed, or its load was called off. */
  Dropped,
}

class WidgetStore(private val context: Context) {
  private val prefs: SharedPreferences = context.getSharedPreferences("groundwork.widgets", Context.MODE_PRIVATE)

  /** What the widget shows, or null until it's been set up. */
  fun choice(id: Int): WidgetChoice? =
    prefs.getString("$id.choice", null)?.let { stored ->
      if (stored == ALL) {
        WidgetChoice.All
      } else {
        val ids = JSONArray(stored)
        WidgetChoice.Picked(List(ids.length(), ids::getString))
      }
    }

  /** The widget's own folder for pictures and the like, removed with it. */
  fun directory(id: Int): File = File(context.noBackupFilesDir, "groundwork-widgets/$id")

  /** Writes [name] in the widget's folder whole, so a redraw never reads half of it. */
  fun write(id: Int, name: String, bytes: ByteArray): File {
    val folder = directory(id).apply { mkdirs() }
    val part = File.createTempFile("write", ".part", folder)
    val file = File(folder, name)

    part.writeBytes(bytes)
    if (!part.renameTo(file)) part.delete()

    return file
  }

  /** Sets what the widget shows, forgetting content loaded for an earlier choice. */
  internal fun choose(id: Int, choice: WidgetChoice) {
    val stored =
      when (choice) {
        WidgetChoice.All -> ALL
        is WidgetChoice.Picked -> JSONArray(choice.ids).toString()
      }

    if (prefs.getString("$id.choice", null) == stored) return

    directory(id).deleteRecursively()
    prefs.edit()
      .putString("$id.choice", stored)
      .remove("$id.content")
      .remove("$id.status")
      .remove("$id.loadedAt")
      .apply()
  }

  internal fun state(id: Int): WidgetState =
    WidgetState(
      choice = choice(id),
      status = prefs.getString("$id.status", null)?.let { name -> WidgetStatus.entries.find { it.name == name } }
        ?: WidgetStatus.NeverLoaded,
      content = prefs.getString("$id.content", null),
      loadedAt = prefs.getLong("$id.loadedAt", 0),
      loading = prefs.getBoolean("$id.loading", false),
    )

  /** Notes that new content is wanted. */
  internal fun ask(id: Int) {
    prefs.edit().putInt("$id.asked", prefs.getInt("$id.asked", 0) + 1).putBoolean("$id.loading", true).apply()
  }

  /** The start of a load, or null when none is wanted. */
  internal fun ticket(id: Int): WidgetTicket? =
    if (prefs.getBoolean("$id.loading", false)) WidgetTicket(prefs.getInt("$id.asked", 0), choice(id)) else null

  /** Keeps what a load found, unless the widget moved on while it ran. */
  internal fun finish(id: Int, ticket: WidgetTicket, load: WidgetLoad, now: Long): WidgetFinish {
    if (!prefs.getBoolean("$id.loading", false)) {
      // A removed widget's load may have written after its folder went
      if (!prefs.contains("$id.asked")) directory(id).deleteRecursively()

      return WidgetFinish.Dropped
    }

    // What was loaded is for the choice before, so it isn't kept
    if (choice(id) != ticket.choice) return WidgetFinish.Again

    val again = prefs.getInt("$id.asked", 0) != ticket.asked

    prefs.edit()
      .apply {
        when (load) {
          is WidgetLoad.Ready -> {
            putString("$id.status", WidgetStatus.Ready.name)
            putString("$id.content", load.content)
            putLong("$id.loadedAt", now)
          }
          WidgetLoad.Offline -> putString("$id.status", WidgetStatus.Offline.name)
          WidgetLoad.SignedOut -> forget(id, WidgetStatus.SignedOut)
          WidgetLoad.Empty -> forget(id, WidgetStatus.Empty)
          WidgetLoad.Gone -> forget(id, WidgetStatus.Gone)
        }

        if (!again) putBoolean("$id.loading", false)
      }
      .apply()

    return if (again) WidgetFinish.Again else WidgetFinish.Done
  }

  /** Ends a load that couldn't run, keeping the last content. */
  internal fun stop(id: Int) {
    if (!prefs.getBoolean("$id.loading", false)) return

    prefs.edit().putBoolean("$id.loading", false).putString("$id.status", WidgetStatus.Offline.name).apply()
  }

  internal fun remove(ids: IntArray) {
    val edit = prefs.edit()

    ids.forEach { id ->
      KEYS.forEach { edit.remove("$id.$it") }
      directory(id).deleteRecursively()
    }

    edit.apply()
  }

  /**
   * Moves each choice to the id Android gave the widget on restore. Content
   * isn't moved, as its pictures aren't backed up, so it loads again.
   */
  internal fun restore(oldIds: IntArray, newIds: IntArray) {
    // Read them all first: a new id may be another widget's old one
    val choices = oldIds.map { prefs.getString("$it.choice", null) }

    remove(oldIds)

    val edit = prefs.edit()

    newIds.zip(choices).forEach { (id, choice) ->
      KEYS.forEach { edit.remove("$id.$it") }
      directory(id).deleteRecursively()
      choice?.let { edit.putString("$id.choice", it) }
    }

    edit.apply()
  }

  private fun SharedPreferences.Editor.forget(id: Int, status: WidgetStatus) {
    directory(id).deleteRecursively()
    putString("$id.status", status.name)
    remove("$id.content")
    remove("$id.loadedAt")
  }

  private companion object {
    const val ALL = "all"

    val KEYS = listOf("choice", "status", "content", "loadedAt", "loading", "asked")
  }
}
