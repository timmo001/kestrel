/**
 * The widget's outside: full bleed for one item, or a header with a title,
 * the content's time and refresh. It shows a message in place of content
 * that isn't there.
 */
package dev.timmo.groundwork.widgets

import android.view.View
import android.widget.RemoteViews

object WidgetFrame {
  private const val NARROW = 220f

  /** A header over [content], which is only asked for when there's content to draw. */
  fun header(widget: WidgetRender, title: CharSequence, content: (String) -> RemoteViews): RemoteViews {
    val context = widget.context
    val views = RemoteViews(context.packageName, R.layout.gw_widget_header)
    val palette = widget.palette
    val offline = widget.status == WidgetStatus.Offline && widget.content != null

    palette.background(views, android.R.id.background, WidgetColor.SurfaceDefault)
    views.setTextViewText(R.id.gw_widget_title, title)
    palette.text(views, R.id.gw_widget_title, WidgetColor.TextStrong)
    // A narrow widget keeps the whole of the offline line over the title
    views.setViewVisibility(
      R.id.gw_widget_title,
      if (offline && widget.size.width < NARROW) View.INVISIBLE else View.VISIBLE,
    )

    val time =
      when {
        widget.content == null -> null
        offline -> context.getString(R.string.gw_widget_offline_since, widget.time.orEmpty())
        else -> widget.time
      }

    views.setTextViewText(R.id.gw_widget_time, time.orEmpty())
    views.setViewVisibility(R.id.gw_widget_time, if (time == null) View.GONE else View.VISIBLE)
    palette.text(views, R.id.gw_widget_time, if (offline) WidgetColor.Danger else WidgetColor.TextSecondary)

    palette.image(views, R.id.gw_widget_refresh, WidgetColor.TextPrimary)
    palette.spinner(views, R.id.gw_widget_spinner, WidgetColor.Accent)
    refreshing(widget, views)

    views.removeAllViews(R.id.gw_widget_content)
    views.addView(R.id.gw_widget_content, body(widget, content, spinner = false))

    return views
  }

  /** [content] filling the widget. Its own refresh button is in `WidgetPicture.full`. */
  fun bleed(widget: WidgetRender, content: (String) -> RemoteViews): RemoteViews {
    val views = RemoteViews(widget.context.packageName, R.layout.gw_widget_bleed)

    widget.palette.background(views, android.R.id.background, WidgetColor.SurfaceDefault)
    views.removeAllViews(R.id.gw_widget_content)
    views.addView(R.id.gw_widget_content, body(widget, content, spinner = true))

    return views
  }

  /** Swaps the refresh button and the spinner. */
  internal fun refreshing(widget: WidgetRender, views: RemoteViews) {
    views.setViewVisibility(R.id.gw_widget_refresh, if (widget.loading) View.INVISIBLE else View.VISIBLE)
    views.setViewVisibility(R.id.gw_widget_spinner, if (widget.loading) View.VISIBLE else View.GONE)
    views.setOnClickPendingIntent(R.id.gw_widget_refresh, widget.refresh())
  }

  private fun body(widget: WidgetRender, content: (String) -> RemoteViews, spinner: Boolean): RemoteViews {
    val loaded = widget.content

    if (loaded != null && !widget.needsSetup) return content(loaded)

    val (title, hint, tap) =
      when {
        widget.needsSetup -> Triple(R.string.gw_widget_setup_needed, R.string.gw_widget_setup_needed_hint, widget.setup())
        widget.loading -> Triple(R.string.gw_widget_loading, 0, widget.open())
        widget.status == WidgetStatus.SignedOut ->
          Triple(R.string.gw_widget_signed_out, R.string.gw_widget_signed_out_hint, widget.open())
        widget.status == WidgetStatus.Empty ->
          Triple(R.string.gw_widget_empty, R.string.gw_widget_empty_hint, widget.open())
        widget.status == WidgetStatus.Gone ->
          Triple(R.string.gw_widget_gone, R.string.gw_widget_gone_hint, widget.setup())
        widget.status == WidgetStatus.Offline ->
          Triple(R.string.gw_widget_offline, R.string.gw_widget_retry_hint, widget.refresh())
        else -> Triple(R.string.gw_widget_never_loaded, R.string.gw_widget_retry_hint, widget.refresh())
      }

    val context = widget.context
    val views = RemoteViews(context.packageName, R.layout.gw_widget_message)

    views.setTextViewText(R.id.gw_widget_message_title, context.getString(title))
    widget.palette.text(views, R.id.gw_widget_message_title, WidgetColor.TextStrong)
    views.setTextViewText(R.id.gw_widget_message_hint, if (hint == 0) "" else context.getString(hint))
    views.setViewVisibility(R.id.gw_widget_message_hint, if (hint == 0) View.GONE else View.VISIBLE)
    widget.palette.text(views, R.id.gw_widget_message_hint, WidgetColor.TextSecondary)
    views.setViewVisibility(R.id.gw_widget_message_spinner, if (spinner && widget.loading) View.VISIBLE else View.GONE)
    widget.palette.spinner(views, R.id.gw_widget_message_spinner, WidgetColor.Accent)
    views.setOnClickPendingIntent(R.id.gw_widget_message, tap)

    return views
  }
}
