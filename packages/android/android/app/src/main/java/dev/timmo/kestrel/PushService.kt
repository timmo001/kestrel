/**
 * Kestrel's pushes. The shell shows a push as a plain notification; the app
 * shows an alert in its kind's channel, with the kind's own sound when this
 * phone picked it under Sounds and the phone's usual sound when it didn't,
 * as the server says in each push. A tap opens the alert's page, such as
 * the camera on Live, and its buttons open theirs, such as Live and the
 * recording from just before. Anything else goes to the shell.
 *
 * The camera's picture is fetched once the alert shows, with the WebView's
 * cookies, and added large without another sound. While what set an alert
 * off is still in view, it's live: it stays, with a timer from when it
 * started, and `LivePictures` swaps in a fresh frame from the camera every
 * few seconds, until a quiet alert takes its place.
 */
package dev.timmo.kestrel

import android.Manifest
import android.app.Notification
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

  /** An alert as it was last posted, and the picture it shows. */
  private class Posted(val kind: String, val payload: JSONObject, @Volatile var picture: Bitmap?)

  companion object {
    private val pictures = Executors.newSingleThreadExecutor()

    /** Held while posting, so a picture that arrives late never posts over a newer alert. */
    private val lock = Any()

    /** The latest post of each alert, by tag. */
    private val posts = object : LinkedHashMap<String, Posted>() {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Posted>?) = size > 32
    }

    /** The last few pictures, by address, so the alert that ends a live one needn't fetch its picture again. */
    private val fetched = object : LinkedHashMap<String, Bitmap>() {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap>?) = size > 4
    }

    /** An alert's notification id; one alert keeps one notification, which `LivePictures` can run on. */
    fun idOf(tag: String) = tag.hashCode()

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
      val posted = Posted(kind, payload, known)

      synchronized(lock) {
        val notification = build(context, tag, posted, again = false) ?: return

        posts[tag] = posted
        notify(context, tag, notification)
      }

      val frame =
        payload.optJSONObject("data")?.optString("frame")?.ifEmpty { null }?.let { Address.resolve(context, it) }

      if (liveOf(payload) != null && frame != null) {
        LivePictures.follow(context, tag, frame, service)
      } else {
        LivePictures.drop(tag)
      }

      if (image == null || known != null) return

      pictures.execute {
        val picture = fetchPicture(context, image, service) ?: return@execute

        synchronized(fetched) { fetched[image] = picture }

        synchronized(lock) {
          // Only onto this post while it's showing, and not over a fresher frame
          if (posts[tag] !== posted || posted.picture != null || !showing(context, tag)) return@execute

          posted.picture = picture
          build(context, tag, posted, again = true)?.let { notify(context, tag, it) }
        }
      }
    }

    /** Swaps a fresh frame into a live alert, quietly; false once it's no longer live or showing. */
    fun refresh(context: Context, tag: String, frame: Bitmap): Boolean =
      synchronized(lock) {
        val posted = posts[tag]

        if (posted == null || liveOf(posted.payload) == null || !showing(context, tag)) return false

        posted.picture = frame
        build(context, tag, posted, again = true)?.let { notify(context, tag, it) } != null
      }

    /** An alert's notification as it is now, quietly, for `LivePictures` to run on. */
    fun current(context: Context, tag: String): Notification =
      synchronized(lock) { posts[tag]?.let { build(context, tag, it, again = true) } }
        ?: NotificationCompat.Builder(context, AlertChannels.forAlert("motion", false))
          .setSmallIcon(dev.timmo.groundwork.shell.R.drawable.gw_notification_icon)
          .setContentTitle(context.getString(R.string.app_name))
          .setSilent(true)
          .build()

    /** Posts an alert again as it is now, quietly, if it's showing, such as once `LivePictures` lets go of it. */
    fun again(context: Context, tag: String) {
      synchronized(lock) {
        val posted = posts[tag] ?: return

        if (showing(context, tag)) build(context, tag, posted, again = true)?.let { notify(context, tag, it) }
      }
    }

    /** An alert's `ongoing` while it's still live, or null. */
    private fun liveOf(payload: JSONObject) = payload.optJSONObject("ongoing")?.takeUnless { it.optBoolean("done", false) }

    private fun showing(context: Context, tag: String) =
      context.getSystemService(NotificationManager::class.java).activeNotifications.any {
        it.id == idOf(tag) && it.tag == null
      }

    @Suppress("MissingPermission")
    private fun notify(context: Context, tag: String, notification: Notification) =
      NotificationManagerCompat.from(context).notify(idOf(tag), notification)

    /** An alert's notification, live while its `ongoing` isn't done; `again` posts it over itself, quietly. */
    private fun build(context: Context, tag: String, posted: Posted, again: Boolean): Notification? {
      val payload = posted.payload
      val title = payload.optString("title").ifEmpty { return null }
      val sound = payload.optJSONObject("data")?.optString("sound") == "true"
      val ongoing = liveOf(payload)
      val started = ongoing?.optLong("started", 0L) ?: 0L
      val text = ongoing?.optString("status")?.ifEmpty { null } ?: payload.optString("body").ifEmpty { null }
      val picture = posted.picture

      val builder =
        NotificationCompat.Builder(context, AlertChannels.forAlert(posted.kind, sound))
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
        builder.setOngoing(true)

        // The system ticks the timer itself, so it needs no push to stay right
        if (started > 0) builder.setWhen(started).setShowWhen(true).setUsesChronometer(true)
      }

      if (picture != null) {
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

      return builder.build()
    }

    /**
     * Downloads an alert's picture or a camera's frame, which sit behind the
     * same sign-in as the app: the subscription's headers, then the
     * WebView's cookies, which are fresher. Null on any failure, leaving the
     * alert as it was.
     */
    fun fetchPicture(context: Context, url: String, service: String?): Bitmap? =
      runCatching {
          val connection = URL(url).openConnection() as HttpURLConnection

          try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            connection.useCaches = false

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
