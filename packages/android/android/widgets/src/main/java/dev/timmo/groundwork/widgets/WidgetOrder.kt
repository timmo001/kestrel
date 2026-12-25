/**
 * The order on the setup screen, and what saving it stores. Ids that aren't
 * listed stay next to their neighbors, so an item that's away keeps its place.
 */
package dev.timmo.groundwork.widgets

/** [moved] is every id, listed or not, once the user has moved one. */
internal data class WidgetOrder(val moved: List<String>? = null) {
  /** The [listed] ids as the rows show them. */
  fun shown(listed: List<String>, before: WidgetChoice?): List<String> {
    val here = listed.toSet()

    return full(listed, before).filter { it in here }
  }

  /** [id] moved to where the listed item [to] places down is now. */
  fun move(id: String, to: Int, listed: List<String>, before: WidgetChoice?): WidgetOrder {
    val order = full(listed, before).toMutableList()
    val target = order.indexOf(shown(listed, before)[to])

    order.remove(id)
    order.add(target, id)

    return WidgetOrder(order)
  }

  /** What to store: the order as it was, unless listed items changed places. */
  fun stored(listed: List<String>, before: WidgetChoice?): List<String> {
    val moved = moved

    return if (moved == null || shown(listed, before) == WidgetOrder().shown(listed, before)) {
      before?.order.orEmpty()
    } else {
      full(listed, before)
    }
  }

  /** Every id in order, with listed ones it doesn't name last. */
  private fun full(listed: List<String>, before: WidgetChoice?): List<String> {
    val order = moved ?: before?.order.orEmpty()

    return order + (listed - order.toSet())
  }
}
