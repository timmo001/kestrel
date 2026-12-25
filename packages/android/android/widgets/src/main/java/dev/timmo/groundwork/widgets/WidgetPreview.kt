/**
 * The widget picker's live preview, on Android 15 and later: the widget's own
 * `render` with the app's preview content. Published when the kept theme
 * changes; an app calls it again when that content does. Android allows about
 * two an hour. Android 14 shows the app's `previewLayout`.
 */
package dev.timmo.groundwork.widgets

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.util.Log
import android.util.SizeF

object WidgetPreview {
  fun publish(context: Context, provider: ShellWidgetProvider) = publish(context, provider, again = true)

  /** [publish] when there's none, as an app update drops it. */
  internal fun publishMissing(context: Context, provider: ShellWidgetProvider) = publish(context, provider, again = false)

  private fun publish(context: Context, provider: ShellWidgetProvider, again: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return

    val manager = AppWidgetManager.getInstance(context) ?: return
    val component = ComponentName(context, provider.javaClass)

    runCatching {
      val content = provider.preview(context) ?: return
      val info =
        manager.getInstalledProvidersForPackage(context.packageName, null).find { it.provider == component } ?: return

      if (!again && info.generatedPreviewCategories and AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN != 0) return
      val size =
        SizeF(info.targetCellWidth.coerceAtLeast(2) * CELL, info.targetCellHeight.coerceAtLeast(2) * CELL)
      val views =
        provider.render(
          WidgetRender(
            context,
            AppWidgetManager.INVALID_APPWIDGET_ID,
            size,
            WidgetChoice.All(),
            WidgetStatus.Ready,
            content,
            System.currentTimeMillis(),
            false,
            WidgetPalette.of(context),
            WidgetPictures.of(context),
            false,
            null,
          ),
        )

      if (!manager.setWidgetPreview(component, AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN, views)) {
        Log.w("GroundworkWidgets", "Android turned a widget preview down, having had too many")
      }
    }.onFailure { Log.w("GroundworkWidgets", "Couldn't publish a widget preview", it) }
  }

  private const val CELL = 90f
}
