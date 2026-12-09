/**
 * The alerts' notification channels: one for each kind, with that kind's
 * sound, the same file the web and desktop apps play, and one with the
 * phone's usual sound for kinds this phone hasn't picked under Sounds in
 * Kestrel's Settings. A channel's sound plays even while the app is closed,
 * and the person can change any of them in the phone's settings.
 */
package dev.timmo.kestrel

import android.app.NotificationChannel
import android.app.NotificationChannelGroup
import android.app.NotificationManager
import android.content.ContentResolver
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri

object AlertChannels {
  private const val GROUP = "kestrel.alerts"

  /** Alerts whose kind plays no sound of its own here. */
  private const val PLAIN = "kestrel.alerts.other"

  /**
   * Each kind's sound and name, in the order the Sounds group lists them.
   * A channel's sound can't change once it's made, so a new sound for a
   * kind needs a new channel id.
   */
  private val kinds =
    linkedMapOf(
      "person" to (R.raw.person to R.string.channel_person),
      "parcel" to (R.raw.parcel to R.string.channel_parcel),
      "vehicle" to (R.raw.vehicle to R.string.channel_vehicle),
      "animal" to (R.raw.animal to R.string.channel_animal),
      "motion" to (R.raw.motion to R.string.channel_motion),
      "PIR" to (R.raw.pir to R.string.channel_pir),
      "attention" to (R.raw.attention to R.string.channel_attention),
    )

  private fun idOf(kind: String) = "kestrel.alerts.${kind.lowercase()}"

  /** Makes the channels; the system keeps the person's settings for each. */
  fun create(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    val audio =
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    manager.createNotificationChannelGroup(
      NotificationChannelGroup(GROUP, context.getString(R.string.channel_group_alerts))
    )

    val plain =
      NotificationChannel(PLAIN, context.getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_HIGH).apply {
        group = GROUP
        description = context.getString(R.string.channel_alerts_description)
      }

    val own =
      kinds.map { (kind, sound) ->
        val (raw, name) = sound

        NotificationChannel(idOf(kind), context.getString(name), NotificationManager.IMPORTANCE_HIGH).apply {
          group = GROUP
          description = context.getString(R.string.channel_sound_description)
          setSound(soundUri(context, raw), audio)
        }
      }

    manager.createNotificationChannels(own + plain)
  }

  /** The channel an alert goes to: its kind's, with its sound, when this phone plays it. */
  fun forAlert(kind: String, sound: Boolean): String = if (sound && kind in kinds) idOf(kind) else PLAIN

  private fun soundUri(context: Context, raw: Int): Uri =
    Uri.Builder()
      .scheme(ContentResolver.SCHEME_ANDROID_RESOURCE)
      .authority(context.packageName)
      .appendPath(raw.toString())
      .build()
}
