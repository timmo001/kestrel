/**
 * The widget's colors: the theme kept by the shell, or the phone's own, set
 * on `RemoteViews` so the launcher switches light and dark by itself. The
 * phone's colors are set as resources, so a new wallpaper shows too.
 */
package dev.timmo.groundwork.widgets

import android.content.Context
import android.content.res.Configuration
import android.widget.RemoteViews
import dev.timmo.groundwork.shell.ShellColors
import dev.timmo.groundwork.shell.ShellPalette
import dev.timmo.groundwork.shell.ShellTheme

/** A theme color role, as the theme's `--gw-color-*` of the same name. */
enum class WidgetColor(
  private val kept: (ShellColors) -> Int,
  internal val phone: PhoneColor?,
  private val base: Pair<Int, Int> = 0 to 0,
) {
  SurfaceLower(
    ShellColors::surfaceLower,
    PhoneColor(
      R.color.gw_widget_system_surface_lower,
      android.R.color.system_surface_container_lowest_light,
      android.R.color.system_surface_container_lowest_dark,
    ),
  ),
  SurfaceDefault(
    ShellColors::surfaceDefault,
    PhoneColor(
      R.color.gw_widget_system_surface,
      android.R.color.system_surface_light,
      android.R.color.system_surface_dark,
    ),
  ),
  SurfaceRaised(
    ShellColors::surfaceRaised,
    PhoneColor(
      R.color.gw_widget_system_surface_raised,
      android.R.color.system_surface_container_high_light,
      android.R.color.system_surface_container_high_dark,
    ),
  ),
  BorderNormal(
    ShellColors::borderNormal,
    PhoneColor(
      R.color.gw_widget_system_border,
      android.R.color.system_outline_variant_light,
      android.R.color.system_outline_variant_dark,
    ),
  ),
  TextStrong(ShellColors::textStrong, PhoneColor.TEXT),
  TextPrimary(ShellColors::textPrimary, PhoneColor.TEXT),
  TextSecondary(
    ShellColors::textSecondary,
    PhoneColor(
      R.color.gw_widget_system_text_secondary,
      android.R.color.system_on_surface_variant_light,
      android.R.color.system_on_surface_variant_dark,
    ),
  ),
  Accent(ShellColors::accent, PhoneColor.ACCENT),
  FillAccent(ShellColors::fillAccent, PhoneColor.ACCENT),
  OnAccent(
    ShellColors::onAccent,
    PhoneColor(
      R.color.gw_widget_system_on_accent,
      android.R.color.system_on_primary_light,
      android.R.color.system_on_primary_dark,
    ),
  ),
  // The status colors are Base's, unless the kept theme has its own
  Info(ShellColors::info, null, 0xFF276CA9.toInt() to 0xFF5B9EDF.toInt()),
  Success(ShellColors::success, null, 0xFF167839.toInt() to 0xFF52AB68.toInt()),
  Warning(ShellColors::warning, null, 0xFF8A6100.toInt() to 0xFFC49026.toInt()),
  Danger(ShellColors::danger, null, 0xFFAB4A44.toInt() to 0xFFE47C73.toInt());

  internal fun literal(palette: ShellPalette?): Pair<Int, Int> =
    if (palette == null) base else kept(palette.light) to kept(palette.dark)
}

/** A color resource that follows day and night, and its two halves. */
internal class PhoneColor(val dayNight: Int, val light: Int, val dark: Int) {
  companion object {
    val TEXT = PhoneColor(
      R.color.gw_widget_system_text,
      android.R.color.system_on_surface_light,
      android.R.color.system_on_surface_dark,
    )
    val ACCENT = PhoneColor(
      R.color.gw_widget_system_accent,
      android.R.color.system_primary_light,
      android.R.color.system_primary_dark,
    )
  }
}

class WidgetPalette private constructor(private val context: Context, private val kept: ShellPalette?) {
  /** `auto`, or the mode locked in the app. */
  private val mode = kept?.mode ?: "auto"

  // Darker is a theme's own, so the phone has no live color for it
  private val live = kept == null || (kept.dynamic && kept.mode != "darker")

  /** The color now, for a picture or an activity. */
  fun color(role: WidgetColor, night: Boolean = night()): Int {
    val phone = role.phone

    if (live && phone != null) {
      val dark = mode == "dark" || (mode == "auto" && night)
      return context.getColor(if (dark) phone.dark else phone.light)
    }

    val (light, dark) = role.literal(kept)

    return if (night) dark else light
  }

  /** Sets a `TextView`'s text color. */
  fun text(views: RemoteViews, id: Int, role: WidgetColor) {
    val resource = resource(role)

    if (resource != null) {
      views.setColor(id, "setTextColor", resource)
    } else {
      val (light, dark) = role.literal(kept)
      views.setColorInt(id, "setTextColor", light, dark)
    }
  }

  /** Tints a view's background, which gives it its shape. */
  fun background(views: RemoteViews, id: Int, role: WidgetColor) = tint(views, id, "setBackgroundTintList", role)

  /** Tints an `ImageView`'s picture, such as an icon. */
  fun image(views: RemoteViews, id: Int, role: WidgetColor) = tint(views, id, "setImageTintList", role)

  internal fun spinner(views: RemoteViews, id: Int, role: WidgetColor) =
    tint(views, id, "setIndeterminateTintList", role)

  private fun tint(views: RemoteViews, id: Int, method: String, role: WidgetColor) {
    val resource = resource(role)

    if (resource != null) {
      views.setColorStateList(id, method, resource)
    } else {
      val (light, dark) = role.literal(kept)
      views.setColorStateList(id, method, android.content.res.ColorStateList.valueOf(light), android.content.res.ColorStateList.valueOf(dark))
    }
  }

  private fun resource(role: WidgetColor): Int? {
    val phone = role.phone?.takeIf { live } ?: return null

    return when (mode) {
      "light" -> phone.light
      "dark" -> phone.dark
      else -> phone.dayNight
    }
  }

  private fun night() =
    context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

  companion object {
    fun of(context: Context): WidgetPalette = WidgetPalette(context, ShellTheme.read(context))
  }
}
