/**
 * The two widgets, one camera and the cameras, and their setup screens.
 */
package dev.timmo.kestrel

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.Path
import android.text.format.DateFormat
import android.text.format.DateUtils
import android.widget.RemoteViews
import dev.timmo.groundwork.shell.ShellHttpResult
import dev.timmo.groundwork.widgets.ShellWidgetProvider
import dev.timmo.groundwork.widgets.WidgetChoice
import dev.timmo.groundwork.widgets.WidgetColor
import dev.timmo.groundwork.widgets.WidgetFrame
import dev.timmo.groundwork.widgets.WidgetGrid
import dev.timmo.groundwork.widgets.WidgetItem
import dev.timmo.groundwork.widgets.WidgetItems
import dev.timmo.groundwork.widgets.WidgetLoad
import dev.timmo.groundwork.widgets.WidgetPalette
import dev.timmo.groundwork.widgets.WidgetPicture
import dev.timmo.groundwork.widgets.WidgetRender
import dev.timmo.groundwork.widgets.WidgetSetup
import dev.timmo.groundwork.widgets.WidgetStore
import java.io.File
import java.util.Date
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.roundToInt
import kotlin.time.Duration.Companion.minutes
import dev.timmo.groundwork.widgets.R as WidgetsR

/** A drawn camera for the picker, never a real one. */
private const val SAMPLE = "sample/"

/**
 * In dp, at the normal text size. A tile narrower than this, scaled with the
 * text, has no room for more than the time in its badge.
 */
private const val NARROW_TILE = 160f

private fun widgets() = listOf(CameraWidget(), CamerasWidget())

fun hasWidgets(context: Context): Boolean {
  val manager = AppWidgetManager.getInstance(context) ?: return false

  return widgets().any { manager.getAppWidgetIds(ComponentName(context, it.javaClass)).isNotEmpty() }
}

fun refreshWidgets(context: Context) = widgets().forEach { it.refresh(context) }

class CameraWidget : ShellWidgetProvider() {
  override val refreshEvery = 15.minutes

  override fun load(context: Context, id: Int, choice: WidgetChoice): WidgetLoad =
    loadCameras(context, id, choice, one = true)

  override fun preview(context: Context) = cameraContent(samples(context).take(1))

  override fun render(widget: WidgetRender): RemoteViews =
    WidgetFrame.bleed(widget) { content ->
      val camera = keptCameras(content).firstOrNull()
      val picture = camera?.let { picture(widget, it, 1, widget.size.width, widget.size.height) }

      WidgetPicture.full(
        widget,
        picture,
        camera?.name.orEmpty(),
        widget.open(camera?.let { "./?camera=${it.id}" }),
        whole = true,
      )
    }
}

class CamerasWidget : ShellWidgetProvider() {
  override val refreshEvery = 15.minutes

  override fun load(context: Context, id: Int, choice: WidgetChoice): WidgetLoad =
    loadCameras(context, id, choice, one = false)

  override fun preview(context: Context) = cameraContent(samples(context))

  override fun render(widget: WidgetRender): RemoteViews =
    WidgetFrame.header(widget, widget.context.getString(R.string.widget_cameras)) { content ->
      // The content can be from before you set a new order
      val cameras = widget.choice.arrange(keptCameras(content)) { it.id }
      val width = (widget.size.width - 16).coerceAtLeast(40f)
      val height = (widget.size.height - 64).coerceAtLeast(40f)
      val rows = rows(cameras, width / height)
      val longest = rows.maxOfOrNull { it.size } ?: 1
      val cell = (width - 2 * (longest - 1)) / longest
      // A cell under 48dp either way is too small to press on its own, so then
      // every tile opens them all and the grid is one target
      val small = cell < 48 || (height - 2 * (rows.size - 1)) / rows.size.coerceAtLeast(1) < 48
      val narrowest = NARROW_TILE * widget.context.resources.configuration.fontScale
      val together =
        if (widget.choice is WidgetChoice.All) "./" else "./?cameras=" + cameras.joinToString(",") { it.id }

      WidgetGrid.rows(
        widget.context,
        rows.map { row ->
          row.map { camera ->
            val tile = (width - 2 * (row.size - 1)) / row.size

            tile(
              widget,
              camera,
              picture(widget, camera, cameras.size, tile, height / rows.size),
              widget.open(if (small) together else "./?camera=${camera.id}"),
              narrow = tile < narrowest,
            )
          }
        },
      )
    }

  /** As many rows as give tiles nearest 16:9 in a space of [aspect], shorter rows first. */
  private fun rows(cameras: List<KeptCamera>, aspect: Float): List<List<KeptCamera>> {
    if (cameras.isEmpty()) return emptyList()

    val count =
      (1..cameras.size).minBy { rows -> abs(ln(aspect * rows / (cameras.size.toFloat() / rows) / (16f / 9f))) }
    val base = cameras.size / count
    val longer = cameras.size % count
    var start = 0

    return List(count) { row ->
      val length = base + if (row >= count - longer) 1 else 0

      cameras.subList(start, start + length).also { start += length }
    }
  }
}

/** The picture a widget keeps of [camera], whole and in its own shape. */
private fun picture(widget: WidgetRender, camera: KeptCamera, count: Int, width: Float, height: Float): Bitmap? =
  widget.pictures.get(camera.id, count, widget.px(width), widget.px(height)) { w, h ->
    if (camera.id.startsWith(SAMPLE)) {
      sample(widget.palette, camera.id, w, h)
    } else {
      decode(WidgetStore(widget.context).directory(widget.id).resolve(pictureName(camera.id)), w, h)
    }
  }

private fun decode(file: File, width: Int, height: Int): Bitmap? =
  runCatching {
      ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
        val scale = minOf(1f, width.toFloat() / info.size.width, height.toFloat() / info.size.height)

        decoder.setTargetSize(
          (info.size.width * scale).roundToInt().coerceAtLeast(1),
          (info.size.height * scale).roundToInt().coerceAtLeast(1),
        )
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
      }
    }
    .getOrNull()

/** A camera's tile, with a badge when this load didn't get its picture. */
private fun tile(
  widget: WidgetRender,
  camera: KeptCamera,
  picture: Bitmap?,
  open: PendingIntent,
  narrow: Boolean,
): RemoteViews {
  val context = widget.context

  if (camera.got) return WidgetPicture.tile(widget, picture, camera.name, open, whole = true)

  val time =
    when {
      camera.at == 0L -> null
      DateUtils.isToday(camera.at) -> DateFormat.getTimeFormat(context).format(Date(camera.at))
      else ->
        DateUtils.formatDateTime(context, camera.at, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH)
    }
  val offline =
    if (time == null) {
      context.getString(WidgetsR.string.gw_widget_offline)
    } else {
      context.getString(WidgetsR.string.gw_widget_offline_since, time)
    }
  // A narrow tile only has room for the time, and TalkBack still gets the words
  val views =
    WidgetPicture.tile(widget, picture, camera.name, open, if (narrow) time ?: offline else offline, whole = true)

  views.setContentDescription(WidgetsR.id.gw_widget_picture, "${camera.name}, $offline")

  return views
}

private fun samples(context: Context) =
  context.resources.getStringArray(R.array.widget_samples).mapIndexed { index, name ->
    KeptCamera("$SAMPLE$index", name, at = 0, got = true)
  }

/** A 16:9 yard with a house in it, a little different for each [id]. */
private fun sample(palette: WidgetPalette, id: String, width: Int, height: Int): Bitmap {
  val seed = id.removePrefix(SAMPLE).toIntOrNull() ?: 0
  val w = minOf(width, height * 16 / 9).coerceAtLeast(16).toFloat()
  val h = w * 9 / 16
  val bitmap = Bitmap.createBitmap(w.toInt(), h.toInt(), Bitmap.Config.RGB_565)
  val canvas = Canvas(bitmap)
  val paint = Paint(Paint.ANTI_ALIAS_FLAG)

  fun color(role: WidgetColor) = palette.color(role, night = true)

  canvas.drawColor(color(WidgetColor.Info))
  paint.color = color(WidgetColor.Success)
  canvas.drawPath(
    Path().apply {
      moveTo(0f, h * (0.55f + (seed % 3) * 0.08f))
      quadTo(w * (0.25f + (seed % 4) * 0.15f), h * 0.4f, w, h * (0.6f + (seed % 2) * 0.1f))
      lineTo(w, h)
      lineTo(0f, h)
      close()
    },
    paint,
  )
  paint.color = color(WidgetColor.Warning)
  canvas.drawRect(w * (0.12f + seed * 0.18f), h * 0.45f, w * (0.34f + seed * 0.18f), h * 0.8f, paint)

  return bitmap
}

/**
 * What setup offers: the cameras Live shows, asked for as the widgets' own
 * device, which is paired here first when there isn't one.
 */
private fun cameraItems(context: Context): WidgetItems {
  val address =
    Address.get(context)
      ?: run {
        WidgetSignIn.want(context)
        return WidgetItems.SignedOut
      }

  // A second time when the server no longer takes the token it had
  repeat(2) {
    val token =
      WidgetSignIn.token(context, address)
        ?: when (val paired = WidgetSignIn.pair(context, address)) {
          is Pairing.Paired -> paired.token.also { refreshWidgets(context) }
          Pairing.SignedOut -> return WidgetItems.SignedOut
          Pairing.Failed -> return WidgetItems.Failed
        }

    when (val result = WidgetSignIn.request(context, address, "api/cameras", token)) {
      is ShellHttpResult.Ok ->
        return runCatching {
            WidgetItems.Found(
              listedCameras(result.bytes.decodeToString()).filter { it.showing }.map { WidgetItem(it.id, it.name) },
            )
          }
          .getOrDefault(WidgetItems.Failed)
      ShellHttpResult.SignedOut -> WidgetSignIn.drop(context, token)
      is ShellHttpResult.HttpError, is ShellHttpResult.NetworkError -> return WidgetItems.Failed
    }
  }

  return WidgetItems.SignedOut
}

class CameraSetup : WidgetSetup() {
  override val many = false

  override fun items() = cameraItems(this)
}

class CamerasSetup : WidgetSetup() {
  override val many = true

  override fun items() = cameraItems(this)
}
