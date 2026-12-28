/**
 * A widget's load: the server's list, then each camera's picture now, at most
 * four at once, within the module's time limit. What it can't get keeps its
 * last picture, and nothing is written until it has its result.
 */
package dev.timmo.kestrel

import android.content.Context
import android.graphics.BitmapFactory
import android.os.SystemClock
import dev.timmo.groundwork.shell.ShellHttpResult
import dev.timmo.groundwork.widgets.WidgetChoice
import dev.timmo.groundwork.widgets.WidgetLoad
import dev.timmo.groundwork.widgets.WidgetStore
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

private const val LOAD_MS = 25_000L
private const val READ_MS = 20_000L
private const val CONTENT = "cameras.json"

/** Shared by every widget, so the phone asks for no more than four at once. */
private val fetches = Executors.newFixedThreadPool(4)

/** A camera's picture in a widget's folder. */
fun pictureName(id: String) = id.replace('/', '_') + ".jpg"

/** [one] is the widget of one camera. */
fun loadCameras(context: Context, id: Int, choice: WidgetChoice, one: Boolean): WidgetLoad {
  val deadline = SystemClock.elapsedRealtime() + LOAD_MS
  val address = Address.get(context) ?: return WidgetLoad.SignedOut
  // Never pairs: the person may have unpaired the widgets on purpose
  val token =
    WidgetSignIn.token(context, address)
      ?: run {
        WidgetSignIn.want(context)
        return WidgetLoad.SignedOut
      }

  fun signedOut(): WidgetLoad {
    WidgetSignIn.drop(context, token)
    WidgetSignIn.want(context)

    return WidgetLoad.SignedOut
  }

  fun get(path: String, readMs: Long): ShellHttpResult {
    val left = (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(1)

    return WidgetSignIn.request(
      context,
      address,
      path,
      token,
      connectTimeoutMs = minOf(left, 5_000).toInt(),
      readTimeoutMs = minOf(left, readMs).toInt(),
    )
  }

  // Its timeouts are for each read, so a list that trickles in could outlast
  // them. On a thread of its own, off the pool, it holds up no pictures.
  val listing = FutureTask { get("api/cameras", 10_000) }

  Thread(listing).start()

  val list =
    runCatching {
        listing.get((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
      }
      .getOrElse {
        listing.cancel(true)
        return WidgetLoad.Offline
      }
  val listed =
    when (list) {
      is ShellHttpResult.Ok ->
        runCatching { listedCameras(list.bytes.decodeToString()) }.getOrElse { return WidgetLoad.Offline }
      ShellHttpResult.SignedOut -> return signedOut()
      is ShellHttpResult.HttpError, is ShellHttpResult.NetworkError -> return WidgetLoad.Offline
    }

  val folder = WidgetStore(context).directory(id)
  val kept = keptCameras(runCatching { File(folder, CONTENT).readText() }.getOrNull())
  val tiles =
    when (val plan = planCameras(one, choice, listed, kept)) {
      is CameraPlan.Show -> plan.tiles
      CameraPlan.Empty -> return WidgetLoad.Empty
      CameraPlan.Gone -> return WidgetLoad.Gone
    }

  // One camera without a picture to fetch shows offline over its last one
  if (one && tiles.none { it.fetch }) return WidgetLoad.Offline

  val width = if (tiles.size == 1) 1024 else if (tiles.size <= 3) 800 else 480
  val wanted =
    tiles
      .filter { it.fetch }
      .associate { tile ->
        tile.id to fetches.submit(Callable { get("api/cameras/${tile.id}/frame?width=$width", READ_MS) })
      }
  val answers =
    wanted.mapValues { (_, answer) ->
      runCatching {
          answer.get((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
        }
        .getOrNull()
    }

  // So one still waiting its turn never starts
  wanted.values.forEach { it.cancel(true) }

  if (answers.values.any { it == ShellHttpResult.SignedOut }) return signedOut()

  val pictures = answers.mapNotNull { (camera, answer) -> picture(answer)?.let { camera to it } }.toMap()

  if (wanted.isNotEmpty() && pictures.isEmpty()) return WidgetLoad.Offline

  val store = WidgetStore(context)
  val now = System.currentTimeMillis()
  val cameras =
    tiles.map { tile ->
      val picture = pictures[tile.id]

      if (picture == null) {
        KeptCamera(tile.id, tile.name, kept.find { it.id == tile.id }?.at ?: 0, got = false)
      } else {
        store.write(id, pictureName(tile.id), picture)
        KeptCamera(tile.id, tile.name, now, got = true)
      }
    }
  val content = cameraContent(cameras)
  val shown = tiles.map { pictureName(it.id) }.toSet()

  folder.listFiles()?.filter { it.name.endsWith(".jpg") && it.name !in shown }?.forEach { it.delete() }
  store.write(id, CONTENT, content.toByteArray())

  return WidgetLoad.Ready(content)
}

/** The answer's bytes, when they're a picture. */
private fun picture(answer: ShellHttpResult?): ByteArray? {
  val bytes = (answer as? ShellHttpResult.Ok)?.bytes ?: return null
  val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }

  BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)

  return bytes.takeIf { bounds.outWidth > 0 }
}
