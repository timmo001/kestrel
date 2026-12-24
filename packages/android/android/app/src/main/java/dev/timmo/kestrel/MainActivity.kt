/**
 * Kestrel's activity: the shell, opening Kestrel's own web client at the
 * address the person gave, or the bundled address page until there's one.
 * Whatever signs in before Kestrel, such as a login page in front of it,
 * stays in the app as in a browser, so a password manager fills it in, and
 * its passkeys work where the site lists the app in its assetlinks.json. The
 * page's push requests carry the WebView's sign-in, so they get past that
 * login too, and are sent again each time the app opens, in case Android
 * renewed the push address while the app was closed. What the page puts
 * full screen, such as a player, covers the app with the system bars hidden.
 */
package dev.timmo.kestrel

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebResourceErrorCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import dev.timmo.groundwork.shell.Bridge
import dev.timmo.groundwork.shell.Push
import dev.timmo.groundwork.shell.ShellActivity
import org.json.JSONObject

class MainActivity : ShellActivity() {
  /** The address page: the bundled one, or its dev server in debug builds. */
  private val addressPage: String
    get() = super.startUrl

  /** Kestrel at its address, or the address page until there's one. */
  override val startUrl: String
    get() = Address.get(this) ?: addressPage

  override fun allowedOrigins(): Set<String> =
    super.allowedOrigins() + Address.originOf(addressPage) + listOfNotNull(Address.get(this)?.let(Address::originOf))

  /** Whether a page is Kestrel's or the app's own, rather than a sign-in on the way. */
  private fun ours(url: String?) = url != null && Address.originOf(url) in allowedOrigins()

  /** Whether the push subscription was sent again since the app started. */
  private var pushRefreshed = false

  /** Ends the watch for a widget starting to wait, while the app is on screen. */
  private var stopWatching: (() -> Unit)? = null

  /**
   * Whether the page showing is Kestrel's own client, which asks for the
   * address as it starts: a sign-in page never does, even at Kestrel's address.
   */
  private var clientUp = false

  /** The link last opened in the app since it came to the front. */
  private var link: String? = null

  /** Whether [showSignIn] may still load, since the app came to the front. */
  private var maySignIn = false

  /** What the page shows full screen, such as a player, while it does. */
  private var fullScreen: Pair<View, WebChromeClient.CustomViewCallback>? = null

  /** Back leaves full screen before it steps back through the page. */
  private val leaveFullScreen =
    object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() {
        fullScreen?.second?.onCustomViewHidden()
        hideFullScreen()
      }
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    AlertChannels.create(this)
    // Added after the shell's own, so it's asked first
    onBackPressedDispatcher.addCallback(this, leaveFullScreen)
  }

  /** Shows what the page put full screen over everything, with the system bars hidden. */
  private fun showFullScreen(view: View, callback: WebChromeClient.CustomViewCallback) {
    if (fullScreen != null) {
      callback.onCustomViewHidden()
      return
    }

    fullScreen = view to callback
    view.setBackgroundColor(Color.BLACK)
    (window.decorView as ViewGroup).addView(
      view,
      ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
    )
    WindowCompat.getInsetsController(window, window.decorView).apply {
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.systemBars())
    }
    leaveFullScreen.isEnabled = true
  }

  private fun hideFullScreen() {
    val (view, _) = fullScreen ?: return

    fullScreen = null
    (window.decorView as ViewGroup).removeView(view)
    WindowCompat.getInsetsController(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
    leaveFullScreen.isEnabled = false
  }

  /**
   * Keeps sign-in pages in the app: a redirect, or any page opened from one
   * that isn't Kestrel's, such as a login page's own links and its way back.
   * Links from Kestrel's own pages to elsewhere still open in the browser.
   * When Kestrel's address doesn't answer, the address page says so.
   */
  override fun createWebView(): WebView =
    super.createWebView().apply {
      // Passkeys, through Credential Manager and the phone's passkey
      // providers, such as a password manager. Android only offers a site's
      // passkeys to the app when the site lists it in its assetlinks.json
      if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
        WebSettingsCompat.setWebAuthenticationSupport(settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
      }

      // The page's full screen, such as a player's: the WebView hands over a
      // view to show, which the shell doesn't, so without this it does nothing
      webChromeClient =
        object : ShellChromeClient() {
          override fun onShowCustomView(view: View, callback: CustomViewCallback) = showFullScreen(view, callback)

          override fun onHideCustomView() = hideFullScreen()
        }

      webViewClient =
        object : ShellWebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val scheme = request.url.scheme?.lowercase()
            val web = scheme == "http" || scheme == "https"

            if (web && request.isForMainFrame && (request.isRedirect || !ours(view.url))) return false

            return super.shouldOverrideUrlLoading(view, request)
          }

          override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            super.onPageStarted(view, url, favicon)
            clientUp = false
          }

          override fun onPageFinished(view: WebView, url: String?) {
            super.onPageFinished(view, url)

            val address = Address.get(this@MainActivity) ?: return

            if (url == null || Address.originOf(url) != Address.originOf(address)) return

            refreshPush()
            pairWidgets()
          }

          override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceErrorCompat) {
            super.onReceivedError(view, request, error)

            if (!request.isForMainFrame || Address.originOf(request.url.toString()) == Address.originOf(addressPage)) {
              return
            }

            view.post { view.loadUrl("$addressPage?unreachable=1") }
          }
        }
    }

  override fun onBridgeReady(bridge: Bridge) {
    // The phone's name, for the server's list of devices and push clients
    bridge.handle("phone") { _, reply -> reply.ok(JSONObject().put("name", Build.MODEL)) }

    bridge.handle("address") { _, reply ->
      clientUp = true
      reply.ok(JSONObject().put("url", Address.get(this) ?: JSONObject.NULL))
    }

    // Keeps the address and opens it, or a page there, such as a pairing link
    bridge.handle("open") { request, reply ->
      val params = request.paramsObject
      val url = params.getString("url")

      // The widgets' sign-in is for the address before
      val changed = url != Address.get(this)

      if (changed) {
        WidgetSignIn.forget(this)
        if (hasWidgets(this)) WidgetSignIn.want(this)
      }
      Address.set(this, url)
      if (changed) refreshWidgets(this)
      reply.ok(true)
      refreshOrigins(params.optString("page").ifEmpty { url })
    }

    bridge.handle("changeAddress") { _, reply ->
      reply.ok(true)
      webView.loadUrl(addressPage)
    }

    // The shell's push requests, signed in as the page is, and kept so they
    // can be sent again
    bridge.handle("subscribePush") { request, reply ->
      withNotificationPermission { granted ->
        if (!granted) return@withNotificationPermission reply.ok("denied")

        val params = request.paramsObject

        Address.setPush(this, params)
        Push.subscribe(this, signedIn(params)) { reply.ok(it) }
      }
    }

    bridge.handle("unsubscribePush") { request, reply ->
      Address.setPush(this, null)
      Push.unsubscribe(this, signedIn(request.paramsObject)) { reply.ok(true) }
    }
  }

  /**
   * Signs the widgets in, when one is waiting and a page of Kestrel's is up,
   * and runs [signedOut] when the app itself isn't signed in.
   */
  private fun pairWidgets(signedOut: () -> Unit = {}) {
    WidgetSignIn.appOpened(this, ::refreshWidgets, signedOut)
  }

  /** [pairWidgets], unless the page showing isn't at Kestrel's address. */
  private fun pairFromKestrel() {
    val address = Address.get(this) ?: return

    if (webView.url?.let(Address::originOf) == Address.originOf(address)) {
      pairWidgets { runOnUiThread(::showSignIn) }
    }
  }

  /**
   * Loads Kestrel again for whatever signs in before it to show its login,
   * which a page already up never does. Once each time the app comes to the
   * front, so it can't loop, and only over a page of Kestrel's own that isn't
   * its Pair page, where someone may be typing a code.
   */
  private fun showSignIn() {
    if (!maySignIn || !clientUp) return

    val address = Address.get(this) ?: return
    val page = webView.url?.let(Uri::parse) ?: return

    if (Address.originOf(page.toString()) != Address.originOf(address) || page.lastPathSegment == "pair") return

    maySignIn = false
    webView.loadUrl(link ?: address)
  }

  /** A link, such as a widget's camera, which [showSignIn] loads instead. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    link = deepLinkUrl(intent) ?: link
  }

  /**
   * A widget can start waiting while the app is on screen, such as when the
   * app was opened before its refresh had answered. Off screen nothing is
   * watched, so a load never pairs.
   */
  override fun onStart() {
    super.onStart()
    maySignIn = true
    stopWatching = WidgetSignIn.whenWanted(this, ::pairFromKestrel)
  }

  override fun onStop() {
    stopWatching?.invoke()
    stopWatching = null
    maySignIn = false
    link = null
    super.onStop()
  }

  /**
   * An app already up loads no page on the way back to it, so a widget that was
   * unpaired meanwhile signs in again here.
   */
  override fun onResume() {
    super.onResume()
    pairFromKestrel()
  }

  /**
   * Push options with the WebView's cookies for the server, so the requests
   * get past whatever signs in before Kestrel, as the page's own do.
   */
  private fun signedIn(params: JSONObject): JSONObject {
    val service = params.getString("service")
    val headers = params.optJSONObject("headers") ?: JSONObject()

    CookieManager.getInstance().getCookie(service)?.let { headers.put("Cookie", it) }

    return JSONObject(params.toString()).put("headers", headers)
  }

  /**
   * Sends the push subscription again once a page of Kestrel's has loaded,
   * so it's signed in: Android can renew the push address while the app is
   * closed, and the login in front of Kestrel may have turned it away then.
   */
  private fun refreshPush() {
    if (pushRefreshed) return

    val params = Address.push(this) ?: return

    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return

    // Only for the address the app opens now
    if (Address.originOf(params.getString("service")) != Address.get(this)?.let(Address::originOf)) return

    pushRefreshed = true
    Push.subscribe(this, signedIn(params)) {}
  }
}
