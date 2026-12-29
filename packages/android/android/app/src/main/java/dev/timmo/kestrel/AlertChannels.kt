/**
 * The alerts' notification channels: one for each kind, with that kind's
 * sound, the same file the web app plays, two with the phone's usual sound
 * for kinds this phone hasn't picked under Sounds in Kestrel's Settings, and
 * a silent one for alerts that have ended or are beneath a higher kind on
 * their camera. A channel's sound plays even while the app is closed, and
 * the person can change any of them in the phone's settings.
 *
 * Kinds rank as the server ranks them: a person, the doorbell, a parcel and a
 * problem with the server pop up on the screen, a vehicle, an animal, motion
 * and PIR only sound. A channel's importance and sound can't change once it's made, so a
 * change needs new channel ids, and the old ones are deleted here.
 */
package dev.timmo.kestrel

import android.app.NotificationChannel
import android.app.NotificationChannelGroup
import android.app.NotificationManager
import android.content.ContentResolver
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import androidx.core.app.NotificationCompat

object AlertChannels {
  private const val GROUP = "kestrel.alerts"

  /** Every channel id starts with this; a change to any channel's importance or sound needs a new one. */
  private const val PREFIX = "kestrel.alerts.v2"

  /** Alerts of a kind that pops up, which play no sound of their own here. */
  private const val PLAIN_URGENT = "$PREFIX.other.urgent"

  /** Alerts of a kind that only sounds, which play no sound of their own here. */
  private const val PLAIN = "$PREFIX.other"

  /** Alerts that have ended, or are beneath a higher kind on their camera. */
  private const val QUIET = "$PREFIX.quiet"

  /** The channel ids before kinds were ranked, deleted so they don't linger in the phone's settings. */
  private val retired =
    listOf("kestrel.alerts.other") +
      listOf("person", "parcel", "vehicle", "animal", "motion", "pir", "attention").map { "kestrel.alerts.$it" }

  /** A kind's sound, name and rank, 0 the highest. */
  private class Kind(val sound: Int, val name: Int, val rank: Int)

  /** Each kind, in the order the Sounds group lists them. */
  private val kinds =
    linkedMapOf(
      "person" to Kind(R.raw.person, R.string.channel_person, 0),
      "doorbell" to Kind(R.raw.doorbell, R.string.channel_doorbell, 0),
      "parcel" to Kind(R.raw.parcel, R.string.channel_parcel, 0),
      "vehicle" to Kind(R.raw.vehicle, R.string.channel_vehicle, 1),
      "animal" to Kind(R.raw.animal, R.string.channel_animal, 2),
      "motion" to Kind(R.raw.motion, R.string.channel_motion, 3),
      "PIR" to Kind(R.raw.pir, R.string.channel_pir, 3),
      "attention" to Kind(R.raw.attention, R.string.channel_attention, 0),
    )

  private fun idOf(kind: String) = "$PREFIX.${kind.lowercase()}"

  /** A kind's rank, 0 the highest, as the server ranks them; an unknown kind ranks with motion. */
  fun rankOf(kind: String) = kinds[kind]?.rank ?: 3

  /** Whether a kind pops up on the screen, rather than only sounding. */
  private fun urgent(kind: String) = rankOf(kind) == 0

  /** Makes the channels and deletes the retired ones; the system keeps the person's settings for each. */
  fun create(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    val audio =
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    retired.forEach(manager::deleteNotificationChannel)

    manager.createNotificationChannelGroup(
      NotificationChannelGroup(GROUP, context.getString(R.string.channel_group_alerts))
    )

    val plain =
      listOf(
        NotificationChannel(PLAIN_URGENT, context.getString(R.string.channel_alerts_urgent), NotificationManager.IMPORTANCE_HIGH),
        NotificationChannel(PLAIN, context.getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_DEFAULT),
      ).onEach {
        it.group = GROUP
        it.description = context.getString(R.string.channel_alerts_description)
      }

    val quiet =
      NotificationChannel(QUIET, context.getString(R.string.channel_quiet), NotificationManager.IMPORTANCE_LOW).apply {
        group = GROUP
        description = context.getString(R.string.channel_quiet_description)
        setSound(null, null)
      }

    val own =
      kinds.map { (kind, each) ->
        val importance = if (urgent(kind)) NotificationManager.IMPORTANCE_HIGH else NotificationManager.IMPORTANCE_DEFAULT

        NotificationChannel(idOf(kind), context.getString(each.name), importance).apply {
          group = GROUP
          description = context.getString(R.string.channel_sound_description)
          setSound(soundUri(context, each.sound), audio)
        }
      }

    manager.createNotificationChannels(own + plain + quiet)
  }

  /**
   * The channel an alert goes to: the silent one when it's quiet, else its
   * kind's, with its sound, when this phone plays it, else the phone's usual
   * sound.
   */
  fun forAlert(kind: String, sound: Boolean, quiet: Boolean): String =
    when {
      quiet -> QUIET
      sound && kind in kinds -> idOf(kind)
      urgent(kind) -> PLAIN_URGENT
      else -> PLAIN
    }

  /** An alert's priority, for phones from before channels, to match its channel. */
  fun priorityOf(kind: String, quiet: Boolean): Int =
    when {
      quiet -> NotificationCompat.PRIORITY_LOW
      urgent(kind) -> NotificationCompat.PRIORITY_HIGH
      else -> NotificationCompat.PRIORITY_DEFAULT
    }

  private fun soundUri(context: Context, raw: Int): Uri =
    Uri.Builder()
      .scheme(ContentResolver.SCHEME_ANDROID_RESOURCE)
      .authority(context.packageName)
      .appendPath(raw.toString())
      .build()
}
