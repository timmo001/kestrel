package dev.timmo.kestrel

import dev.timmo.groundwork.widgets.WidgetChoice
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetCamerasTest {
  private data class Case(
    val name: String,
    val listed: List<ListedCamera>,
    val kept: List<KeptCamera>,
    val one: CameraPlan,
    val all: CameraPlan,
    val picked: CameraPlan,
  )

  private val camera = "shed/1"

  private fun listed(id: String, showing: Boolean = true) = ListedCamera(id, id, showing)

  private fun kept(id: String, at: Long = 1) = KeptCamera(id, id, at, true)

  private fun show(vararg tiles: Pair<String, Boolean>) =
    CameraPlan.Show(tiles.map { (id, fetch) -> CameraTile(id, id, fetch) })

  /** What a widget shows of the camera `shed/1`, alone, with all, and picked with `gate/1`. */
  private val cases =
    listOf(
      Case(
        "listed and showing",
        listed = listOf(listed(camera), listed("gate/1")),
        kept = listOf(kept(camera)),
        one = show(camera to true),
        all = show(camera to true, "gate/1" to true),
        picked = show(camera to true, "gate/1" to true),
      ),
      Case(
        "listed, signal lost",
        listed = listOf(listed(camera, showing = false), listed("gate/1")),
        kept = listOf(kept(camera)),
        one = show(camera to false),
        all = show("gate/1" to true),
        picked = show(camera to false, "gate/1" to true),
      ),
      Case(
        "not listed, but another of its source is",
        listed = listOf(listed("shed/2"), listed("gate/1")),
        kept = listOf(kept(camera)),
        one = CameraPlan.Gone,
        all = show("shed/2" to true, "gate/1" to true),
        picked = show("gate/1" to true),
      ),
      Case(
        "not listed, nor any other of its source",
        listed = listOf(listed("gate/1")),
        kept = listOf(kept("gate/1"), kept(camera)),
        one = show(camera to false),
        all = show("gate/1" to true),
        picked = show("gate/1" to true, camera to false),
      ),
      Case(
        "not listed, nor its source, with no picture kept",
        listed = listOf(listed("gate/1")),
        kept = listOf(kept(camera, at = 0)),
        one = show(camera to false),
        all = show("gate/1" to true),
        picked = show("gate/1" to true),
      ),
      Case(
        "no cameras at all",
        listed = emptyList(),
        kept = emptyList(),
        one = show(camera to false),
        all = CameraPlan.Empty,
        picked = CameraPlan.Empty,
      ),
    )

  @Test
  fun showsEachCameraAsItsCaseSays() {
    for (case in cases) {
      assertEquals(
        "one, ${case.name}",
        case.one,
        planCameras(true, WidgetChoice.Picked(listOf(camera)), case.listed, case.kept),
      )
      assertEquals("all, ${case.name}", case.all, planCameras(false, WidgetChoice.All(), case.listed, case.kept))
      assertEquals(
        "picked, ${case.name}",
        case.picked,
        planCameras(false, WidgetChoice.Picked(listOf(camera, "gate/1")), case.listed, case.kept),
      )
    }
  }

  @Test
  fun followsTheOrderYouSet() {
    val order = listOf("gate/1", camera, "yard/1")

    assertEquals(
      "all, with a new camera",
      show("gate/1" to true, camera to true, "yard/1" to true, "barn/1" to true),
      planCameras(
        false,
        WidgetChoice.All(order),
        listOf(listed("barn/1"), listed(camera), listed("yard/1"), listed("gate/1")),
        emptyList(),
      ),
    )
    // Kept from before the order was set, so last time's place isn't the order's
    assertEquals(
      "picked, with a missing camera",
      show("gate/1" to true, camera to false, "yard/1" to true),
      planCameras(
        false,
        WidgetChoice.Picked(listOf(camera, "yard/1", "gate/1"), order),
        listOf(listed("yard/1"), listed("gate/1")),
        listOf(kept(camera), kept("yard/1"), kept("gate/1")),
      ),
    )
  }

  @Test
  fun saysSoWhenNoPickedCameraIsLeft() {
    assertEquals(
      CameraPlan.Gone,
      planCameras(false, WidgetChoice.Picked(listOf(camera)), listOf(listed("shed/2")), listOf(kept(camera))),
    )
  }
}
