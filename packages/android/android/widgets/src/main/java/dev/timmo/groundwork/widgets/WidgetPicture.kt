/**
 * A picture with its name on a dark band. The band and the status badge keep
 * their colors in every theme, as they sit on pictures.
 */
package dev.timmo.groundwork.widgets

import android.app.PendingIntent
import android.graphics.Bitmap
import android.view.View
import android.widget.RemoteViews

object WidgetPicture {
  /**
   * One item filling the widget, with its time, an offline badge and refresh.
   * The picture is cropped to fill it, or shown [whole].
   */
  fun full(
    widget: WidgetRender,
    picture: Bitmap?,
    name: CharSequence,
    open: PendingIntent,
    whole: Boolean = false,
  ): RemoteViews {
    val context = widget.context
    val offline = widget.status == WidgetStatus.Offline
    val time = widget.time
    val badge = if (offline) context.getString(R.string.gw_widget_offline_since, time.orEmpty()) else null
    val caption =
      if (offline || time == null) name else context.getString(R.string.gw_widget_named_time, name, time)
    val views = draw(R.layout.gw_widget_picture, widget, picture, caption, badge, open, whole)

    WidgetFrame.refreshing(widget, views)

    return views
  }

  /**
   * A cell of a `WidgetGrid`, with [badge] for a state of its own. The picture
   * is cropped to fill it, or shown [whole].
   */
  fun tile(
    widget: WidgetRender,
    picture: Bitmap?,
    name: CharSequence,
    open: PendingIntent,
    badge: CharSequence? = null,
    whole: Boolean = false,
  ): RemoteViews {
    val views = draw(R.layout.gw_widget_tile, widget, picture, name, badge, open, whole)

    widget.palette.background(views, R.id.gw_widget_picture, WidgetColor.SurfaceRaised)

    return views
  }

  private fun draw(
    layout: Int,
    widget: WidgetRender,
    picture: Bitmap?,
    caption: CharSequence,
    badge: CharSequence?,
    open: PendingIntent,
    whole: Boolean,
  ): RemoteViews {
    val views = RemoteViews(widget.context.packageName, layout)

    // RemoteViews can't set a scale type, so there's a view for each. Both are
    // shown or hidden every time, as a launcher may draw over the last views.
    views.setImageViewBitmap(if (whole) R.id.gw_widget_whole else R.id.gw_widget_image, picture)
    views.setViewVisibility(R.id.gw_widget_image, if (whole) View.GONE else View.VISIBLE)
    views.setViewVisibility(R.id.gw_widget_whole, if (whole) View.VISIBLE else View.GONE)
    views.setTextViewText(R.id.gw_widget_caption, caption)
    views.setTextViewText(R.id.gw_widget_badge, badge ?: "")
    views.setViewVisibility(R.id.gw_widget_badge, if (badge == null) View.GONE else View.VISIBLE)
    views.setContentDescription(
      R.id.gw_widget_picture,
      if (badge == null) caption else "$caption, $badge",
    )
    views.setOnClickPendingIntent(R.id.gw_widget_picture, open)

    return views
  }
}
