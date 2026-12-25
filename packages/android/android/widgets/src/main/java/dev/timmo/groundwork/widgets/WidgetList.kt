/**
 * The setup screen's rows when they can be put in order: the button for all of
 * them, then a tick box and a drag handle each. A row moves by dragging its
 * handle, by the handle's menu or keys, and by the box's accessibility actions.
 */
package dev.timmo.groundwork.widgets

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.CompoundButton
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.PopupMenu
import androidx.core.graphics.ColorUtils
import androidx.recyclerview.widget.ItemTouchHelper
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.abs
import kotlin.math.roundToInt

/** A move from the menu, a key or an accessibility action. */
private enum class WidgetMove(val label: Int, val key: Int) {
  Up(R.string.gw_widget_setup_move_up, KeyEvent.KEYCODE_DPAD_UP),
  Down(R.string.gw_widget_setup_move_down, KeyEvent.KEYCODE_DPAD_DOWN),
  Top(R.string.gw_widget_setup_move_top, KeyEvent.KEYCODE_MOVE_HOME),
  Bottom(R.string.gw_widget_setup_move_bottom, KeyEvent.KEYCODE_MOVE_END);

  /** Where it takes a row from [from], with [last] the last place. */
  fun target(from: Int, last: Int) =
    when (this) {
      Up -> maxOf(from - 1, 0)
      Down -> minOf(from + 1, last)
      Top -> 0
      Bottom -> last
    }
}

/** [moved] is told each move: the item's id, and its new place among [items]. */
@SuppressLint("ViewConstructor")
internal class WidgetList(
  context: Context,
  private val palette: WidgetPalette,
  private val header: View,
  items: List<WidgetItem>,
  private val box: () -> CompoundButton,
  private val bind: (CompoundButton, WidgetItem) -> Unit,
  private val moved: (String, Int) -> Unit,
) : RecyclerView(context) {
  private val keys = items.withIndex().associate { it.value.id to it.index + 1L }
  private val rows = items.toMutableList()
  private val linear = LinearLayoutManager(context)
  private val entries = Entries()
  private val touch = ItemTouchHelper(Drag())

  init {
    layoutManager = linear
    entries.setHasStableIds(true)
    adapter = entries
    touch.attachToRecyclerView(this)
  }

  /** Shows the ticks again. */
  fun ticked() = entries.notifyItemRangeChanged(1, rows.size, TICKED)

  private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

  private fun move(from: Int, to: Int) {
    val item = rows.removeAt(from)

    moved(item.id, to)
    rows.add(to, item)
    entries.notifyItemMoved(from + 1, to + 1)
  }

  /** A move without a drag, keeping the focus on [source] and saying where the item went. */
  // Accessibility focus is only put back where it was, if the row was laid out as a new view
  @SuppressLint("AccessibilityFocus")
  private fun step(row: Row, how: WidgetMove, spoken: Boolean? = null, source: (Row) -> View) {
    val position = row.bindingAdapterPosition
    if (position == NO_POSITION) return

    val from = position - 1
    val to = how.target(from, rows.lastIndex)
    if (to == from) return

    val name = rows[from].name
    val focused = spoken ?: source(row).isAccessibilityFocused
    val first = linear.findFirstVisibleItemPosition()
    val offset = linear.findViewByPosition(first)?.let { it.top - paddingTop } ?: 0

    move(from, to)
    // Worded now, as another move can change the list before it's said
    val said = context.getString(R.string.gw_widget_setup_moved, name, to + 1, rows.size)
    // The list would otherwise follow a moved row that was at its top
    linear.scrollToPositionWithOffset(first, offset)
    post {
      linear.scrollToPosition(to + 1)
      post {
        (findViewHolderForAdapterPosition(to + 1) as? Row)?.let(source)?.let { view ->
          view.requestFocus()
          if (focused) view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
        }
        // Said after the focus is back, or the focused view's name cuts it off.
        // Deprecated, but the only way to say this without adding to the screen
        @Suppress("DEPRECATION")
        announceForAccessibility(said)
      }
    }
  }

  private fun menu(row: Row) {
    val from = row.bindingAdapterPosition - 1
    if (from < 0) return

    // The platform's menu, light or dark as the screen is. DeviceDefault's doesn't gray out disabled moves
    val dark = ColorUtils.calculateLuminance(palette.color(WidgetColor.SurfaceDefault)) < 0.5
    val themed = ContextThemeWrapper(
      context,
      if (dark) android.R.style.Theme_Material else android.R.style.Theme_Material_Light,
    )

    // Read now, as the menu takes the focus while it's open
    val spoken = row.handle.isAccessibilityFocused

    PopupMenu(themed, row.handle, Gravity.END).apply {
      WidgetMove.entries.forEach { how ->
        menu.add(how.label).apply {
          isEnabled = how.target(from, rows.lastIndex) != from
          setOnMenuItemClickListener {
            step(row, how, spoken) { it.handle }
            true
          }
        }
      }
      show()
    }
  }

  private open class Entry(view: View) : ViewHolder(view)

  // The touch listener only starts drags, leaving a press to the button's own click
  @SuppressLint("ClickableViewAccessibility")
  private inner class Row(
    view: LinearLayout,
    val box: CompoundButton,
    val handle: ImageButton,
  ) : Entry(view) {
    init {
      // So a list laid out again can give the focus back to the same one
      box.id = View.generateViewId()
      handle.id = View.generateViewId()
      handle.setOnClickListener { menu(this) }
      handle.setOnKeyListener { _, code, event ->
        val how = WidgetMove.entries.find { it.key == code }

        if (how != null && event.action == KeyEvent.ACTION_DOWN) step(this, how) { it.handle }
        how != null
      }
      handle.setOnTouchListener(Grab(this))
      box.accessibilityDelegate = Moves(this)
    }
  }

  /** Starts a drag once a finger on the handle moves, so a press still opens the menu. */
  // It never takes a press over, so the button's own click still runs
  @SuppressLint("ClickableViewAccessibility")
  private inner class Grab(private val row: Row) : View.OnTouchListener {
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private var x = 0f
    private var y = 0f
    private var dragging = false

    override fun onTouch(view: View, event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          x = event.rawX
          y = event.rawY
          dragging = false
          // Or the list would take the finger as a scroll
          view.parent.requestDisallowInterceptTouchEvent(true)
        }
        MotionEvent.ACTION_MOVE ->
          if (!dragging && (abs(event.rawX - x) > slop || abs(event.rawY - y) > slop)) {
            dragging = true
            // Ends the button's press, as the list's cancel stops here once this returns true
            MotionEvent.obtain(event).apply {
              action = MotionEvent.ACTION_CANCEL
              view.onTouchEvent(this)
              recycle()
            }
            view.parent.requestDisallowInterceptTouchEvent(false)
            touch.startDrag(row)
          }
      }

      return dragging
    }
  }

  private inner class Moves(private val row: Row) : View.AccessibilityDelegate() {
    override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
      super.onInitializeAccessibilityNodeInfo(host, info)

      val from = row.bindingAdapterPosition - 1
      if (from < 0) return

      WidgetMove.entries
        .filter { it.target(from, rows.lastIndex) != from }
        .forEach { info.addAction(AccessibilityNodeInfo.AccessibilityAction(it.label, context.getString(it.label))) }
    }

    override fun performAccessibilityAction(host: View, action: Int, args: android.os.Bundle?): Boolean {
      val how = WidgetMove.entries.find { it.label == action }
        ?: return super.performAccessibilityAction(host, action, args)

      step(row, how) { it.box }
      return true
    }
  }

  private inner class Entries : Adapter<Entry>() {
    override fun getItemCount() = rows.size + 1

    override fun getItemViewType(position: Int) = if (position == 0) HEADER else ROW

    override fun getItemId(position: Int) = if (position == 0) 0L else keys.getValue(rows[position - 1].id)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Entry {
      val width = ViewGroup.LayoutParams.MATCH_PARENT
      val height = ViewGroup.LayoutParams.WRAP_CONTENT

      if (viewType == HEADER) {
        header.layoutParams = LayoutParams(width, height)
        return Entry(header)
      }

      val tick = box()
      val ripple = TypedValue()
      context.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)

      val handle = ImageButton(context).apply {
        setImageResource(R.drawable.gw_widget_drag)
        imageTintList = ColorStateList.valueOf(palette.color(WidgetColor.TextSecondary))
        setBackgroundResource(ripple.resourceId)
      }

      val line = LinearLayout(context).apply {
        gravity = Gravity.CENTER_VERTICAL
        layoutParams = LayoutParams(width, height)
        addView(tick, LinearLayout.LayoutParams(0, height, 1f))
        addView(handle, LinearLayout.LayoutParams(dp(48), dp(48)))
      }

      return Row(line, tick, handle)
    }

    override fun onBindViewHolder(holder: Entry, position: Int) {
      if (holder !is Row) return

      val item = rows[position - 1]

      bind(holder.box, item)
      holder.handle.contentDescription = context.getString(R.string.gw_widget_setup_move, item.name)
    }
  }

  private inner class Drag : ItemTouchHelper.SimpleCallback(ItemTouchHelper.UP or ItemTouchHelper.DOWN, 0) {
    override fun isLongPressDragEnabled() = false

    override fun getDragDirs(recyclerView: RecyclerView, viewHolder: ViewHolder) =
      if (viewHolder is Row) super.getDragDirs(recyclerView, viewHolder) else 0

    override fun canDropOver(recyclerView: RecyclerView, current: ViewHolder, target: ViewHolder) = target is Row

    override fun onMove(recyclerView: RecyclerView, viewHolder: ViewHolder, target: ViewHolder): Boolean {
      move(viewHolder.bindingAdapterPosition - 1, target.bindingAdapterPosition - 1)
      viewHolder.itemView.performHapticFeedback(HapticFeedbackConstants.SEGMENT_TICK)
      return true
    }

    override fun onSwiped(viewHolder: ViewHolder, direction: Int) = Unit

    override fun onSelectedChanged(viewHolder: ViewHolder?, actionState: Int) {
      super.onSelectedChanged(viewHolder, actionState)

      if (actionState != ItemTouchHelper.ACTION_STATE_DRAG || viewHolder == null) return

      viewHolder.itemView.setBackgroundColor(palette.color(WidgetColor.SurfaceRaised))
      viewHolder.itemView.performHapticFeedback(HapticFeedbackConstants.SEGMENT_TICK)
    }

    override fun clearView(recyclerView: RecyclerView, viewHolder: ViewHolder) {
      super.clearView(recyclerView, viewHolder)
      viewHolder.itemView.background = null
    }
  }

  private companion object {
    const val HEADER = 0
    const val ROW = 1
    const val TICKED = "ticked"
  }
}
