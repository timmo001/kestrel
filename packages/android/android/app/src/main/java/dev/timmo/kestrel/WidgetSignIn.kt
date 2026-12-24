/**
 * The widgets' own sign-in: a device that can only see pictures, so a lost
 * phone's widget can't open anything else. The WebView's sign-in pairs it,
 * and only while the person is in the app or in a widget's setup, so a
 * widget the server has unpaired stays signed out until then.
 *
 * The token is kept with the address it's for, in preferences left out of
 * backups and device transfer. It's never given to the WebView, a log, an
 * intent or a widget's content.
 */
package dev.timmo.kestrel

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.webkit.CookieManager
import dev.timmo.groundwork.shell.ShellHttp
import dev.timmo.groundwork.shell.ShellHttpResult
import java.net.URL
import java.util.concurrent.Executors
import org.json.JSONObject

/** What one try at pairing found. */
sealed interface Pairing {
  /** [device] is its id on the server, to remove it by. */
  class Paired(val token: String, val device: String) : Pairing

  /** The app has no sign-in to pair with. */
  data object SignedOut : Pairing

  data object Failed : Pairing
}

/**
 * Pairs a device that can only see pictures, with [send] signed in as the app
 * is. A server from before pictures-only devices ignores the scope and pairs
 * one that can do everything: that one is unpaired again, and nothing is kept.
 */
internal fun pairForPictures(
  name: String,
  send: (method: String, path: String, body: String?) -> ShellHttpResult,
): Pairing {
  fun answer(result: ShellHttpResult, read: (JSONObject) -> Pairing): Pairing =
    when (result) {
      is ShellHttpResult.Ok ->
        runCatching { read(JSONObject(result.bytes.decodeToString())) }.getOrDefault(Pairing.Failed)
      ShellHttpResult.SignedOut -> Pairing.SignedOut
      is ShellHttpResult.HttpError, is ShellHttpResult.NetworkError -> Pairing.Failed
    }

  return answer(send("POST", "api/devices/code", null)) { code ->
    val request =
      JSONObject()
        .put("code", code.getString("code"))
        .put("name", name)
        .put("kind", "android")
        .put("scope", PICTURES)

    answer(send("POST", "api/devices/pair", request.toString())) { paired ->
      val device = paired.getJSONObject("device")

      if (device.optString("scope") == PICTURES) {
        Pairing.Paired(paired.getString("token"), device.getString("id"))
      } else {
        send("DELETE", "api/devices/${device.getString("id")}", null)
        Pairing.Failed
      }
    }
  }
}

private const val PICTURES = "pictures"

object WidgetSignIn {
  /** Named in `data_extraction_rules.xml` too, which keeps it out of backups. */
  private const val PREFS = "kestrel.widgets"
  private const val TOKEN = "token"
  private const val ADDRESS = "address"
  private const val DEVICE = "device"
  private const val WAITING = "waiting"

  private val pairing = Any()
  private val background = Executors.newSingleThreadExecutor()

  /** The token for [address], or null when there's none for it. */
  fun token(context: Context, address: String): String? =
    prefs(context).let { prefs -> prefs.getString(TOKEN, null)?.takeIf { prefs.getString(ADDRESS, null) == address } }

  /** Forgets [token], which the server no longer takes, unless there's a newer one by now. */
  @Synchronized
  fun drop(context: Context, token: String) {
    val prefs = prefs(context)

    if (prefs.getString(TOKEN, null) == token) prefs.edit().remove(TOKEN).apply()
  }

  /** Forgets the sign-in, such as when the address changes. */
  @Synchronized
  fun forget(context: Context) {
    prefs(context).edit().remove(TOKEN).remove(ADDRESS).remove(DEVICE).apply()
  }

  /** Notes that a widget or setup needs a sign-in, to pair when the app is next open. */
  fun want(context: Context) = prefs(context).edit().putBoolean(WAITING, true).apply()

  /**
   * Runs [wanted] on the main thread when something starts waiting for a
   * sign-in, until the answer is run.
   */
  fun whenWanted(context: Context, wanted: () -> Unit): () -> Unit {
    val prefs = prefs(context.applicationContext)
    val listener =
      SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == WAITING && prefs.getBoolean(WAITING, false)) wanted()
      }

    prefs.registerOnSharedPreferenceChangeListener(listener)

    return { prefs.unregisterOnSharedPreferenceChangeListener(listener) }
  }

  /**
   * The token for [address], pairing when there's none. Blocks, so call it off
   * the main thread, and only while the person is there: never from a load.
   */
  fun pair(context: Context, address: String): Pairing =
    synchronized(pairing) {
      val prefs = prefs(context)

      token(context, address)?.let {
        // Or the next to start waiting would go unnoticed
        prefs.edit().remove(WAITING).apply()
        return Pairing.Paired(it, prefs.getString(DEVICE, null).orEmpty())
      }

      val before = prefs.getString(DEVICE, null)?.takeIf { prefs.getString(ADDRESS, null) == address }
      val send = { method: String, path: String, body: String? ->
        request(context, address, path, token = null, method = method, body = body)
      }
      val result = pairForPictures("Widgets on ${Build.MODEL}".take(80), send)

      // The address may have changed while it paired
      if (result is Pairing.Paired && Address.get(context) == address) {
        prefs.edit()
          .putString(TOKEN, result.token)
          .putString(ADDRESS, address)
          .putString(DEVICE, result.device)
          .remove(WAITING)
          .apply()
        // The one this replaces, if the server still has it
        before?.let { send("DELETE", "api/devices/$it", null) }
      } else {
        want(context)
      }

      result
    }

  /**
   * Pairs once a page of Kestrel's is up in the app, when something's waiting
   * for it, then runs [paired], or [signedOut] when the app has no sign-in to
   * pair with. Neither runs on the main thread.
   */
  fun appOpened(context: Context, paired: (Context) -> Unit, signedOut: () -> Unit = {}) {
    val app = context.applicationContext

    if (!prefs(app).getBoolean(WAITING, false)) return

    background.execute {
      val address = Address.get(app) ?: return@execute

      if (!prefs(app).getBoolean(WAITING, false)) return@execute

      when (pair(app, address)) {
        is Pairing.Paired -> paired(app)
        Pairing.SignedOut -> signedOut()
        Pairing.Failed -> Unit
      }
    }
  }

  /**
   * A request to Kestrel with [token], when there is one, and the WebView's
   * cookies, which get it past a sign-in in front of the server. Blocks.
   */
  fun request(
    context: Context,
    address: String,
    path: String,
    token: String?,
    method: String = "GET",
    body: String? = null,
    connectTimeoutMs: Int = 5_000,
    readTimeoutMs: Int = 10_000,
  ): ShellHttpResult {
    val headers = LinkedHashMap<String, String>()

    token?.let { headers["Authorization"] = "Bearer $it" }
    // The WebView's own, over the older copy push keeps
    runCatching { CookieManager.getInstance().getCookie(URL(URL(address), path).toString()) }
      .getOrNull()
      ?.let { headers["Cookie"] = it }

    return ShellHttp.request(context, address, path, method, headers, body, connectTimeoutMs, readTimeoutMs)
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
