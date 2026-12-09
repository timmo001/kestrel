/**
 * Kestrel's pushes. The shell shows a push as a plain notification; the app
 * shows an alert in its kind's channel, with the kind's own sound when this
 * phone picked it under Sounds and the phone's usual sound when it didn't,
 * as the server says in each push. A tap opens the alert's page, such as
 * the camera on Live, and its buttons open theirs, such as Live and the
 * recording from just before. Anything else goes to the shell.
 */
package dev.timmo.kestrel

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import dev.timmo.groundwork.shell.Notifications
import dev.timmo.groundwork.shell.ShellConfig
import dev.timmo.groundwork.shell.ShellPushService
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

    show(this, kind, payload)
  }

  companion object {
    /** Shows an alert in its kind's channel, with its page and buttons at Kestrel's address. */
    fun show(context: Context, kind: String, payload: JSONObject) {
      val title = payload.optString("title").ifEmpty { return }
      val tag = payload.optString("tag").ifEmpty { "$kind:$title" }
      val sound = payload.optJSONObject("data")?.optString("sound") == "true"

      if (
        !Notifications(context, ShellConfig.load(context)).allowed ||
          context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
      ) {
        return
      }

      AlertChannels.create(context)

      val builder =
        NotificationCompat.Builder(context, AlertChannels.forAlert(kind, sound))
          .setSmallIcon(dev.timmo.groundwork.shell.R.drawable.gw_notification_icon)
          .setColor(context.getColor(dev.timmo.groundwork.shell.R.color.gw_notification_color))
          .setContentTitle(title)
          .setCategory(NotificationCompat.CATEGORY_EVENT)
          .apply { payload.optString("body").ifEmpty { null }?.let(::setContentText) }
          .setContentIntent(open(context, payload.optString("link").ifEmpty { null }, tag))
          .setAutoCancel(true)
          .setSilent(payload.optString("level") == "passive")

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
    }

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
