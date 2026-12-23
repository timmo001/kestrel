/** What an app's `render` draws from, once for each size the launcher may show. */
package dev.timmo.groundwork.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.format.DateFormat
import android.text.format.DateUtils
import android.util.SizeF
import dev.timmo.groundwork.shell.ShellIntents
import java.util.Date
import kotlin.math.roundToInt

class WidgetRender internal constructor(
  val context: Context,
  val id: Int,
  /** The size to draw, in dp. */
  val size: SizeF,
  /** What the widget shows. */
  val choice: WidgetChoice,
  val status: WidgetStatus,
  /** The last content loaded, kept while loading and offline. */
  val content: String?,
  /** When [content] loaded, in milliseconds since 1970, or 0. */
  val loadedAt: Long,
  val loading: Boolean,
  val palette: WidgetPalette,
  val pictures: WidgetPictures,
  internal val needsSetup: Boolean,
  private val info: AppWidgetProviderInfo?,
) {
  /** [dp] in pixels. */
  fun px(dp: Float): Int = (dp * context.resources.displayMetrics.density).roundToInt()

  /** Opens the app, at [link] when there is one. */
  fun open(link: String? = null): PendingIntent = ShellIntents.openAppPendingIntent(context, link)

  /** When the content loaded, as the phone shows a time, or a date before today. */
  val time: String?
    get() =
      when {
        loadedAt == 0L -> null
        DateUtils.isToday(loadedAt) -> DateFormat.getTimeFormat(context).format(Date(loadedAt))
        else -> DateUtils.formatDateTime(context, loadedAt, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH)
      }

  internal fun refresh(): PendingIntent? =
    info?.let {
      PendingIntent.getBroadcast(
        context,
        id,
        Intent(ShellWidgetProvider.ACTION_REFRESH)
          .setComponent(it.provider)
          .addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    }

  /** The setup screen again, or the app when the widget has none. */
  internal fun setup(): PendingIntent {
    val screen = info?.configure ?: return open()

    return PendingIntent.getActivity(
      context,
      id,
      Intent(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
        .setComponent(screen)
        .setData(Uri.parse("groundwork-widget://setup/$id"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }
}
