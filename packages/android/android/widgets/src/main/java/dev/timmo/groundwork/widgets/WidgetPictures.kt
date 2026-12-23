/**
 * The bitmap budget. Android refuses a widget whose bitmaps pass
 * 6 x the screen's pixels in bytes, counting each bitmap once however many
 * sizes use it, so pictures are made once per update and shared.
 */
package dev.timmo.groundwork.widgets

import android.content.Context
import android.graphics.Bitmap
import android.hardware.display.DisplayManager
import android.view.Display
import kotlin.math.floor
import kotlin.math.sqrt

class WidgetPictures internal constructor(private val budget: Long) {
  private val made = HashMap<String, Bitmap?>()

  /**
   * The picture for [key], made once and shared by every size the widget is
   * drawn at. [count] is how many pictures the widget shows. [make] gets the
   * size in pixels to draw or decode at, at most [width] by [height] and
   * within this picture's share; a larger result is scaled down.
   */
  fun get(key: String, count: Int, width: Int, height: Int, make: (width: Int, height: Int) -> Bitmap?): Bitmap? {
    if (made.containsKey(key)) return made[key]

    val share = budget / count.coerceAtLeast(1)
    val (w, h) = fit(width, height, share)
    val bitmap = make(w, h)?.let { within(it, share) }

    made[key] = bitmap

    return bitmap
  }

  private fun within(bitmap: Bitmap, share: Long): Bitmap {
    if (bitmap.allocationByteCount <= share) return bitmap

    val (w, h) = fit(bitmap.width, bitmap.height, share)

    return Bitmap.createScaledBitmap(bitmap, w, h, true)
  }

  internal companion object {
    /** [width] by [height] at the same shape, no more than [bytes] at 4 bytes a pixel. */
    fun fit(width: Int, height: Int, bytes: Long): Pair<Int, Int> {
      val w = width.coerceAtLeast(1)
      val h = height.coerceAtLeast(1)
      val needed = w.toLong() * h * BYTES_PER_PIXEL

      if (needed <= bytes) return w to h

      val scale = sqrt(bytes.toDouble() / needed)

      return floor(w * scale).toInt().coerceAtLeast(1) to floor(h * scale).toInt().coerceAtLeast(1)
    }

    /** Two thirds of Android's limit, leaving room for icons. */
    fun budget(width: Int, height: Int): Long = 4L * width * height

    fun of(context: Context): WidgetPictures {
      val mode = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).mode

      return WidgetPictures(budget(mode.physicalWidth, mode.physicalHeight))
    }

    private const val BYTES_PER_PIXEL = 4
  }
}
