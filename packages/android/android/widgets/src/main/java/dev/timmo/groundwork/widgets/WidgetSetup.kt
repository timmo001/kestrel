/**
 * The screen that asks what a widget shows, when it's added and again from
 * the widget's menu. Native, so it opens at once and can't land on a sign-in
 * page. The app subclasses it, gives the items and declares the activity.
 */
package dev.timmo.groundwork.widgets

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.text.SpannableStringBuilder
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.CompoundButton
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/** Something a widget can show. */
data class WidgetItem(val id: String, val name: CharSequence, val detail: CharSequence? = null)

/** What [WidgetSetup.items] found. */
sealed interface WidgetItems {
  data class Found(val items: List<WidgetItem>) : WidgetItems

  data object SignedOut : WidgetItems

  data object Failed : WidgetItems
}

abstract class WidgetSetup : ComponentActivity() {
  /** Whether many can be ticked, starting with all of them. Otherwise one is picked. */
  protected abstract val many: Boolean

  /** The items to choose from. Runs in the background and may block. */
  protected abstract fun items(): WidgetItems

  private val work = Executors.newSingleThreadExecutor()
  private var ticks = WidgetTicks()
  private var order = WidgetOrder()
  private var items: List<WidgetItem>? = null
  private var restored = false
  private var id = AppWidgetManager.INVALID_APPWIDGET_ID

  private lateinit var palette: WidgetPalette
  private lateinit var middle: FrameLayout
  private lateinit var body: LinearLayout
  private lateinit var save: Button

  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.GroundworkWidgetSetup)
    palette = WidgetPalette.of(this)

    val background = palette.color(WidgetColor.SurfaceDefault)
    val dark = ColorUtils.calculateLuminance(background) < 0.5
    val bars = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark }

    enableEdgeToEdge(bars, bars)
    super.onCreate(savedInstanceState)

    id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    // Backing out adds no widget
    setResult(RESULT_CANCELED, result())

    if (ShellWidgets.info(this, id) == null) {
      finish()
      return
    }

    savedInstanceState?.getStringArrayList(TICKED)?.let {
      ticks = WidgetTicks(it.toSet(), savedInstanceState.getBoolean(ALL))
      restored = true
    }
    order = WidgetOrder(savedInstanceState?.getStringArrayList(ORDER))

    setContentView(screen(background))
    load()
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    if (items != null || restored) {
      outState.putStringArrayList(TICKED, ArrayList(ticks.ids))
      outState.putBoolean(ALL, ticks.all)
    }
    order.moved?.let { outState.putStringArrayList(ORDER, ArrayList(it)) }
  }

  override fun onDestroy() {
    work.shutdownNow()
    super.onDestroy()
  }

  private fun result() = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)

  private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

  private fun screen(background: Int): View {
    val title =
      text(getString(if (many) R.string.gw_widget_setup_many else R.string.gw_widget_setup_one), 22f, WidgetColor.TextStrong)
        .apply {
          setPadding(dp(16), dp(16), dp(16), dp(8))
          isAccessibilityHeading = true
        }

    body = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(16), 0, dp(16), dp(16))
    }

    val adding = WidgetStore(this).choice(id) == null

    save = button(getString(if (adding) R.string.gw_widget_setup_add else R.string.gw_widget_setup_save), filled = true) {
      keep()
    }
    save.isEnabled = false
    save.alpha = 0.5f

    middle = FrameLayout(this).apply { addView(ScrollView(context).apply { addView(body) }) }

    val actions = LinearLayout(this).apply {
      gravity = Gravity.END
      setPadding(dp(16), dp(8), dp(16), dp(8))
      addView(button(getString(R.string.gw_widget_setup_cancel), filled = false) { finish() })
      addView(save)
    }

    return LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(background)
      addView(title)
      addView(middle, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
      addView(actions)

      ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
        val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
        insets
      }
    }
  }

  private fun load() {
    body.removeAllViews()
    body.addView(ProgressBar(this).apply { indeterminateTintList = ColorStateList.valueOf(palette.color(WidgetColor.Accent)) })
    body.addView(message(getString(R.string.gw_widget_loading)))

    work.execute {
      val task = FutureTask { items() }
      Thread(task).start()

      val found = runCatching { task.get(ShellWidgets.LOAD_LIMIT_MS, TimeUnit.MILLISECONDS) }
        .getOrElse {
          task.cancel(true)
          WidgetItems.Failed
        }

      runOnUiThread { if (!isDestroyed) show(found) }
    }
  }

  private fun show(found: WidgetItems) {
    body.removeAllViews()

    when (found) {
      WidgetItems.Failed -> {
        body.addView(message(getString(R.string.gw_widget_setup_failed)))
        body.addView(button(getString(R.string.gw_widget_setup_retry), filled = true) { load() })
      }
      WidgetItems.SignedOut -> {
        body.addView(message(getString(R.string.gw_widget_setup_signed_out)))
        body.addView(
          button(getString(R.string.gw_widget_setup_open), filled = true) {
            packageManager.getLaunchIntentForPackage(packageName)?.let(::startActivity)
            finish()
          },
        )
      }
      is WidgetItems.Found ->
        if (found.items.isEmpty()) {
          body.addView(message(getString(R.string.gw_widget_setup_empty)))
        } else {
          list(found.items)
        }
    }
  }

  private fun list(found: List<WidgetItem>) {
    val ids = found.map { it.id }
    val before = WidgetStore(this).choice(id)

    items = found

    if (!restored) {
      ticks = WidgetTicks.of(before, many)
      restored = true
    }

    ticks = ticks.list(ids)

    val boxes = LinkedHashMap<String, CompoundButton>()
    var rows: WidgetList? = null
    val all = button("", filled = false) {}

    fun changed() {
      boxes.forEach { (item, box) -> box.isChecked = item in ticks.ids }
      rows?.ticked()
      all.setText(if (ticks.everything(ids)) R.string.gw_widget_setup_none else R.string.gw_widget_setup_all)
      save.isEnabled = ids.any { it in ticks.ids }
      save.alpha = if (save.isEnabled) 1f else 0.5f
    }

    fun box(): CompoundButton {
      val box: CompoundButton = if (many) CheckBox(this) else RadioButton(this)

      box.textSize = 16f
      box.setTextColor(palette.color(WidgetColor.TextPrimary))
      box.buttonTintList = ColorStateList.valueOf(palette.color(WidgetColor.Accent))
      box.minHeight = dp(56)
      box.setPaddingRelative(dp(12), dp(4), 0, dp(4))

      return box
    }

    fun bind(box: CompoundButton, item: WidgetItem) {
      box.text = label(item)
      box.isChecked = item.id in ticks.ids
      box.setOnClickListener {
        ticks = if (many) ticks.tick(item.id, box.isChecked, ids, before) else WidgetTicks(setOf(item.id))
        changed()
      }
    }

    if (many) {
      all.setOnClickListener {
        ticks = ticks.toggle(ids)
        changed()
      }
    }

    val width = ViewGroup.LayoutParams.MATCH_PARENT
    val height = ViewGroup.LayoutParams.WRAP_CONTENT

    if (many && found.size > 1) {
      val byId = found.associateBy { it.id }
      val shown = order.shown(ids, before).map(byId::getValue)

      rows = WidgetList(this, palette, all, shown, ::box, ::bind) { item, to ->
        order = order.move(item, to, ids, before)
      }.apply {
        setPadding(dp(16), 0, dp(16), dp(16))
        clipToPadding = false
      }
      middle.removeAllViews()
      middle.addView(rows)
    } else {
      if (many) body.addView(all)
      found.forEach { item ->
        val box = box()

        bind(box, item)
        boxes[item.id] = box
        body.addView(box, LinearLayout.LayoutParams(width, height))
      }
    }

    changed()
  }

  private fun label(item: WidgetItem): CharSequence {
    val detail = item.detail ?: return item.name

    return SpannableStringBuilder(item.name).append("\n").append(
      detail,
      ForegroundColorSpan(palette.color(WidgetColor.TextSecondary)),
      0,
    ).apply {
      setSpan(RelativeSizeSpan(0.875f), length - detail.length, length, 0)
    }
  }

  private fun keep() {
    val found = items ?: return
    val store = WidgetStore(this)

    synchronized(ShellWidgets.lock) {
      val before = store.choice(id)
      val ids = found.map { it.id }
      val choice = ticks.choice(ids, before, order.stored(ids, before)) ?: return

      // An unchanged choice leaves a widget that's showing content alone
      if (choice != before || store.state(id).status != WidgetStatus.Ready) {
        store.choose(id, choice)
        ShellWidgets.refresh(this, id)
      }
    }
    setResult(RESULT_OK, result())
    finish()
  }

  private fun text(value: CharSequence, size: Float, role: WidgetColor) =
    TextView(this).apply {
      text = value
      textSize = size
      setTextColor(palette.color(role))
    }

  private fun message(value: CharSequence) =
    text(value, 16f, WidgetColor.TextPrimary).apply { setPadding(0, dp(16), 0, dp(16)) }

  private fun button(label: CharSequence, filled: Boolean, press: () -> Unit) =
    Button(this, null, 0, android.R.style.Widget_DeviceDefault_Button_Borderless).apply {
      text = label
      isAllCaps = false
      minHeight = dp(48)
      minimumHeight = dp(48)
      setTextColor(palette.color(if (filled) WidgetColor.OnAccent else WidgetColor.Accent))
      if (filled) {
        setBackgroundResource(R.drawable.gw_widget_button)
        backgroundTintList = ColorStateList.valueOf(palette.color(WidgetColor.FillAccent))
      }
      setOnClickListener { press() }
    }

  private companion object {
    const val TICKED = "ticked"
    const val ALL = "all"
    const val ORDER = "order"
  }
}
