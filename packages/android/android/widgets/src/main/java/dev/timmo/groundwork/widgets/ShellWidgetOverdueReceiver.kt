/** Gets the alarm for a load that was asked for and hasn't ended. */
package dev.timmo.groundwork.widgets

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ShellWidgetOverdueReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)

    ShellWidgets.overdue(context, id, intent.getLongExtra(ShellWidgets.ASKED, 0))
  }
}
