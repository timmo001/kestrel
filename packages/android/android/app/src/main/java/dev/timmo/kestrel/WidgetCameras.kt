/**
 * Which cameras a widget shows, from the server's list, its choice and what
 * it kept from last time, and the content it keeps.
 */
package dev.timmo.kestrel

import dev.timmo.groundwork.widgets.WidgetChoice
import org.json.JSONArray
import org.json.JSONObject

/** A camera the server lists. */
data class ListedCamera(
  val id: String,
  /** The name Live uses: the one you gave it, else its source's. */
  val name: String,
  /** Whether Live shows it: it plays live or has stills, and hasn't lost its signal. */
  val showing: Boolean,
)

/** A camera in a widget's content. */
data class KeptCamera(
  val id: String,
  val name: String,
  /** When its picture is from, in milliseconds since 1970, or 0 without one. */
  val at: Long,
  /** Whether the load that made the content got its picture. */
  val got: Boolean,
)

/** A camera to draw: with a picture to fetch, or left offline with what it has. */
data class CameraTile(val id: String, val name: String, val fetch: Boolean)

sealed interface CameraPlan {
  data class Show(val tiles: List<CameraTile>) : CameraPlan

  data object Empty : CameraPlan

  data object Gone : CameraPlan
}

private fun sourceOf(id: String) = id.substringBefore('/')

/**
 * What to show of [listed] for [choice], in the order you set, then the
 * list's. A source that hasn't connected since the server started has no
 * cameras listed, so a camera that isn't listed is only gone when another of
 * its source is. [one] is a widget of one camera, which stays, offline, where
 * a list would leave it out.
 */
fun planCameras(
  one: Boolean,
  choice: WidgetChoice,
  listed: List<ListedCamera>,
  kept: List<KeptCamera>,
): CameraPlan {
  val tiles =
    listed
      .filter { camera ->
        when (choice) {
          is WidgetChoice.All -> camera.showing
          is WidgetChoice.Picked -> camera.id in choice.ids
        }
      }
      .map { CameraTile(it.id, it.name, fetch = it.showing) }
      .toMutableList()

  if (choice is WidgetChoice.Picked) {
    val sources = listed.map { sourceOf(it.id) }.toSet()
    val missing = choice.ids.filter { id -> listed.none { it.id == id } && sourceOf(id) !in sources }

    if (one) {
      missing.forEach { id -> tiles.add(CameraTile(id, kept.find { it.id == id }?.name ?: id, fetch = false)) }
    } else {
      // Each goes after the camera it followed last time, so tiles don't move
      // about when you haven't set an order
      kept.forEachIndexed { index, camera ->
        if (camera.id in missing && camera.at > 0) {
          val before = kept.take(index).asReversed().firstNotNullOfOrNull { earlier ->
            tiles.indexOfFirst { it.id == earlier.id }.takeIf { it >= 0 }
          }

          tiles.add(if (before == null) 0 else before + 1, CameraTile(camera.id, camera.name, fetch = false))
        }
      }
    }
  }

  return when {
    tiles.isNotEmpty() -> CameraPlan.Show(choice.arrange(tiles) { it.id })
    choice is WidgetChoice.All || listed.isEmpty() -> CameraPlan.Empty
    else -> CameraPlan.Gone
  }
}

/** The cameras in the server's answer to `api/cameras`. */
fun listedCameras(json: String): List<ListedCamera> {
  val cameras = JSONArray(json)

  return List(cameras.length()) { index ->
    val camera = cameras.getJSONObject(index)

    ListedCamera(
      id = camera.getString("id"),
      name = if (camera.isNull("label")) camera.getString("name") else camera.getString("label"),
      showing =
        (!camera.isNull("live") || camera.optBoolean("still")) &&
          (camera.isNull("signal") || camera.getBoolean("signal")),
    )
  }
}

fun cameraContent(cameras: List<KeptCamera>): String =
  JSONObject()
    .put(
      "cameras",
      JSONArray(
        cameras.map { JSONObject().put("id", it.id).put("name", it.name).put("at", it.at).put("got", it.got) },
      ),
    )
    .toString()

/** A widget's content, or nothing when there's none or an earlier app's can't be read. */
fun keptCameras(content: String?): List<KeptCamera> =
  runCatching {
      val cameras = JSONObject(content!!).getJSONArray("cameras")

      List(cameras.length()) { index ->
        val camera = cameras.getJSONObject(index)

        KeptCamera(camera.getString("id"), camera.getString("name"), camera.getLong("at"), camera.getBoolean("got"))
      }
    }
    .getOrDefault(emptyList())
