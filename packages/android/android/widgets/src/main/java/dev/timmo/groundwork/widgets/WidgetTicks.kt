/**
 * What's ticked on the setup screen, and what saving it stores. Picks that
 * aren't listed stay ticked, so an item that's away for a while isn't lost.
 */
package dev.timmo.groundwork.widgets

/** The ticked ids, listed or not. With [all], whatever is listed is ticked. */
internal data class WidgetTicks(val ids: Set<String> = emptySet(), val all: Boolean = false) {
  fun list(listed: List<String>) = if (all) copy(ids = ids + listed) else this

  fun everything(listed: List<String>) = ids.containsAll(listed)

  /**
   * Ticking the last unticked item means all of them, unless that's back to
   * the picks in [before]: with others away, those can be all that's listed.
   */
  fun tick(id: String, on: Boolean, listed: List<String>, before: WidgetChoice?): WidgetTicks {
    val next = if (on) ids + id else ids - id
    val asBefore = before is WidgetChoice.Picked && next == before.ids.toSet()

    return WidgetTicks(next, all = on && !asBefore && next.containsAll(listed))
  }

  /** The button that ticks everything, or clears it all, listed or not. */
  fun toggle(listed: List<String>) =
    if (everything(listed)) WidgetTicks() else WidgetTicks(ids + listed, all = true)

  /** What to store over [before], or null when nothing listed is ticked. */
  fun choice(
    listed: List<String>,
    before: WidgetChoice?,
    order: List<String> = before?.order.orEmpty(),
  ): WidgetChoice? {
    if (listed.none { it in ids }) return null
    if (all) return WidgetChoice.All(order)

    // As stored, so saving with nothing changed stores the same
    val kept = (before as? WidgetChoice.Picked)?.ids.orEmpty().filter { it in ids }

    return WidgetChoice.Picked(kept + (ids - kept.toSet()), order)
  }

  companion object {
    /** What setup opens with. Many start with everything, to take away from. */
    fun of(chosen: WidgetChoice?, many: Boolean) =
      if (chosen is WidgetChoice.Picked) WidgetTicks(chosen.ids.toSet()) else WidgetTicks(all = many)
  }
}
