package dev.timmo.kestrel

import dev.timmo.groundwork.shell.ShellHttpResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetSignInTest {
  private val sent = mutableListOf<String>()

  private fun pair(device: String): Pairing =
    pairForPictures("Widgets on a phone") { method, path, _ ->
      sent += "$method $path"

      val answer =
        when (path) {
          "api/devices/code" -> """{"code":"ABCDEFGH"}"""
          "api/devices/pair" -> """{"device":$device,"token":"secret"}"""
          else -> ""
        }

      ShellHttpResult.Ok(200, answer.toByteArray(), "application/json")
    }

  @Test
  fun keepsADeviceThatCanOnlySeePictures() {
    val result = pair("""{"id":"one","scope":"pictures"}""")

    assertEquals("secret", (result as Pairing.Paired).token)
    assertEquals(listOf("POST api/devices/code", "POST api/devices/pair"), sent)
  }

  /** A server that ignores the scope pairs a full device, which mustn't stay. */
  @Test
  fun unpairsADeviceThatCanDoMore() {
    for (device in listOf("""{"id":"one"}""", """{"id":"one","scope":"full"}""")) {
      sent.clear()

      assertTrue(pair(device) is Pairing.Failed)
      assertEquals("DELETE api/devices/one", sent.last())
    }
  }
}
