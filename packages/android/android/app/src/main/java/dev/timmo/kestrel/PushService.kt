/**
 * Kestrel's pushes. The shell shows a push as a plain notification; the app
 * shows an alert in its kind's channel, with the kind's own sound when this
 * phone picked it under Sounds and the phone's usual sound when it didn't,
 * as the server says in each push. A tap opens the alert's page, such as
 * the camera on Live, and its buttons open theirs, such as Live and the
 * recording from just before. Anything else goes to the shell.
 *
 * While what set an alert off is still in view, it's live: a Live Update on
 * Android 16, with a timer from when it started, until a quiet alert takes
 * its place. The camera's picture is fetched once the alert shows, with the
 * WebView's cookies, and added without another sound: small while it's
 * live, then large.
 */
package dev.timmo.kestrel

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import dev.timmo.groundwork.shell.Notifications
import dev.timmo.groundwork.shell.Push
import dev.timmo.groundwork.shell.ShellConfig
import dev.timmo.groundwork.shell.ShellPushService
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import org.json.JSONObject
import org.unifiedpush.android.connector.data.PushMessage

class PushService : ShellPushService() {
  override fun onMessage(message: PushMessage, instance: String) {
    val payload = runCatching { JSONObject(message.content.decodeToString()) }.getOrNull()
    val kind = payload?.optJSONObject("data")?.optString("kind")?.ifEmpty { null }

    if (!message.decrypted || payload == null || kind == null) {
      super.onMessage(message, instance)
      return
    }

    show(this, kind, payload, instance)
  }

  companion object {
    private val pictures = Executors.newSingleThreadExecutor()

    /** The latest post of each alert, by tag, so a picture that's slow to arrive doesn't bring back an older one. */
    private val latest = ConcurrentHashMap<String, Any>()

    /** The last few pictures, by address, so the alert that ends a live one needn't fetch its picture again. */
    private val fetched = object : LinkedHashMap<String, Bitmap>() {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap>?) = size > 4
    }

    /**
     * Shows an alert in its kind's channel, with its page and buttons at
     * Kestrel's address, then its picture once it's fetched. `service` is
     * the push subscription's, whose headers the picture is fetched with.
     */
    fun show(context: Context, kind: String, payload: JSONObject, service: String? = null) {
      val tag = payload.optString("tag").ifEmpty { "$kind:${payload.optString("title")}" }

      if (
        !Notifications(context, ShellConfig.load(context)).allowed ||
          context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
      ) {
        return
      }

      AlertChannels.create(context)

      val image = payload.optString("image").ifEmpty { null }?.let { Address.resolve(context, it) }
      val known = image?.let { synchronized(fetched) { fetched[it] } }
      val post = Any()

      latest[tag] = post

      if (!post(context, kind, payload, tag, known, again = false)) return

      if (image == null || known != null) return

      pictures.execute {
        val picture = fetchPicture(context, image, service) ?: return@execute

        synchronized(fetched) { fetched[image] = picture }

        // Only onto this post, while it's still showing
        val showing =
          context.getSystemService(NotificationManager::class.java).activeNotifications.any { it.tag == tag }

        if (latest[tag] === post && showing) post(context, kind, payload, tag, picture, again = true)
      }
    }

    /** Posts an alert, live while its `ongoing` isn't done; `again` adds the picture to one already showing, quietly. */
    private fun post(
      context: Context,
      kind: String,
      payload: JSONObject,
      tag: String,
      picture: Bitmap?,
      again: Boolean,
    ): Boolean {
      val title = payload.optString("title").ifEmpty { return false }
      val sound = payload.optJSONObject("data")?.optString("sound") == "true"
      val ongoing = payload.optJSONObject("ongoing")?.takeUnless { it.optBoolean("done", false) }
      val started = ongoing?.optLong("started", 0L) ?: 0L
      val text = ongoing?.optString("status")?.ifEmpty { null } ?: payload.optString("body").ifEmpty { null }

      val builder =
        NotificationCompat.Builder(context, AlertChannels.forAlert(kind, sound))
          .setSmallIcon(dev.timmo.groundwork.shell.R.drawable.gw_notification_icon)
          .setColor(context.getColor(dev.timmo.groundwork.shell.R.color.gw_notification_color))
          .setContentTitle(title)
          .setCategory(NotificationCompat.CATEGORY_EVENT)
          .apply { text?.let(::setContentText) }
          .setContentIntent(open(context, payload.optString("link").ifEmpty { null }, tag))
          .setAutoCancel(ongoing == null)
          .setOnlyAlertOnce(again)
          .setSilent(again || payload.optString("level") == "passive")

      if (ongoing != null) {
        // A Live Update takes no large picture, so it shows small until the alert ends
        builder.setOngoing(true).setRequestPromotedOngoing(true).setShortCriticalText(chipOf(kind))
        picture?.let(builder::setLargeIcon)

        // The system ticks the timer itself, so it needs no push to stay right
        if (started > 0) builder.setWhen(started).setShowWhen(true).setUsesChronometer(true)
      } else if (picture != null) {
        builder
          .setLargeIcon(picture)
          .setStyle(NotificationCompat.BigPictureStyle().bigPicture(picture).bigLargeIcon(null as Bitmap?))
      }

      // Android shows the first three: Live, then the recording
      payload.optJSONArray("actions")?.let { actions ->
        for (index in 0 until minOf(actions.length(), 3)) {
          val action = actions.optJSONObject(index) ?: continue
          val label = action.optString("title").ifEmpty { continue }
          val link = action.optString("link").ifEmpty { continue }

          builder.addAction(0, label, open(context, link, "$tag#$index"))
        }
      }

      @Suppress("MissingPermission")
      NotificationManagerCompat.from(context).notify(tag, 0, builder.build())

      return true
    }

    /** The status bar chip's few letters for a live alert, such as `Person`. */
    private fun chipOf(kind: String) = kind.replaceFirstChar { it.uppercase() }.take(7)

    /**
     * Downloads an alert's picture, which sits behind the same sign-in as
     * the app: the subscription's headers, then the WebView's cookies, which
     * are fresher. Null on any failure, leaving the alert without it.
     */
    private fun fetchPicture(context: Context, url: String, service: String?): Bitmap? =
      runCatching {
          val connection = URL(url).openConnection() as HttpURLConnection

          try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000

            service?.let { Push.headers(context, it) }?.let { headers ->
              headers.keys().forEach { connection.setRequestProperty(it, headers.getString(it)) }
            }

            runCatching { CookieManager.getInstance().getCookie(url) }
              .getOrNull()
              ?.let { connection.setRequestProperty("Cookie", it) }

            if (connection.responseCode !in 200..299) return@runCatching null

            connection.inputStream.use(BitmapFactory::decodeStream)
          } finally {
            connection.disconnect()
          }
        }
        .getOrNull()

    /** Opens the app at a link the server sent, resolved against Kestrel's address. */
    private fun open(context: Context, link: String?, key: String): PendingIntent {
      val intent =
        (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()).apply {
          flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
          Address.resolve(context, link)?.let {
            action = Intent.ACTION_VIEW
            data = Uri.parse(it)
          }
        }

      return PendingIntent.getActivity(
        context,
        key.hashCode(),
        intent,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    }
  }
}
