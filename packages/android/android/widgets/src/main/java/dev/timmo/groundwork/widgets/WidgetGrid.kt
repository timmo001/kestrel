/**
 * Cells in rows or columns. Each line, and each cell in a line, takes an
 * equal share by weight, so the grid fills its space exactly at any size and
 * count. A cell keeps its own tap, and can be another grid.
 */
package dev.timmo.groundwork.widgets

import android.content.Context
import android.widget.RemoteViews

object WidgetGrid {
  /** [rows] from the top, each cell of a row from the start. */
  fun rows(context: Context, rows: List<List<RemoteViews>>): RemoteViews =
    grid(context, rows, R.layout.gw_widget_rows, R.layout.gw_widget_row, R.layout.gw_widget_row_cell)

  /** [columns] from the start, each cell of a column from the top. */
  fun columns(context: Context, columns: List<List<RemoteViews>>): RemoteViews =
    grid(context, columns, R.layout.gw_widget_columns, R.layout.gw_widget_column, R.layout.gw_widget_column_cell)

  private fun grid(
    context: Context,
    lines: List<List<RemoteViews>>,
    outer: Int,
    inner: Int,
    wrapper: Int,
  ): RemoteViews {
    val views = RemoteViews(context.packageName, outer)

    // A launcher may apply this over an earlier update, so start empty
    views.removeAllViews(R.id.gw_widget_lines)
    lines.forEach { cells ->
      val line = RemoteViews(context.packageName, inner)

      line.removeAllViews(R.id.gw_widget_line)
      cells.forEach { cell ->
        val wrapped = RemoteViews(context.packageName, wrapper)

        wrapped.removeAllViews(R.id.gw_widget_cell)
        wrapped.addView(R.id.gw_widget_cell, cell)
        line.addView(R.id.gw_widget_line, wrapped)
      }
      views.addView(R.id.gw_widget_lines, line)
    }

    return views
  }
}
