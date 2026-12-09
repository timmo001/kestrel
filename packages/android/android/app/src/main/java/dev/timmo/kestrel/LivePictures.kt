/**
 * Keeps a live alert's picture fresh: while what set it off is still in
 * view, a fresh frame from the camera every 2 seconds, for at most 6
 * minutes, a little past the server's own 5 minute limit on a live alert.
 * It runs as a foreground service on the live alert's own notification, so
 * it adds none of its own, and stops once no alert is live. A push that
 * Android doesn't let start it leaves the alert with its first picture.
 */
package dev.timmo.kestrel

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

class LivePictures : Service() {
  private val main = Handler(Looper.getMainLooper())

  /** The alert the service runs on, which stays its notification until it stops. */
  private var front: String? = null
  private var running = false
  private var lastStart = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val tag = front ?: intent?.getStringExtra(TAG) ?: ""

    lastStart = startId

    // Every start must be answered with startForeground, or Android stops the app
    try {
      startForeground(PushService.idOf(tag), PushService.current(this, tag), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } catch (error: Exception) {
      follows.clear()
      stopSelf(startId)
      return START_NOT_STICKY
    }

    front = tag

    if (!running) {
      running = true
      thread(name = "LivePictures") { refresh() }
    }

    return START_NOT_STICKY
  }

  /** Swaps a fresh frame into each live alert every 2 seconds, until none is live. */
  private fun refresh() {
    while (true) {
      val began = SystemClock.elapsedRealtime()

      follows.entries.removeIf { began > it.value.until }
      if (follows.isEmpty()) break

      follows.forEach { (tag, follow) ->
        val frame = PushService.fetchPicture(this, follow.frame, follow.service)

        // A frame that didn't come is tried again next time
        if (frame != null && !PushService.refresh(this, tag, frame)) follows.remove(tag, follow)
      }

      Thread.sleep((EVERY - (SystemClock.elapsedRealtime() - began)).coerceAtLeast(0))
    }

    main.post {
      if (follows.isNotEmpty()) {
        thread(name = "LivePictures") { refresh() }
        return@post
      }

      running = false
      stopForeground(STOP_FOREGROUND_DETACH)
      // Posted again away from the service, so it shows as an alert of its own
      front?.let { PushService.again(this, it) }
      front = null
      stopSelf(lastStart)
    }
  }

  /** A live alert being kept fresh: where its frames come from, and until when at most. */
  private class Follow(val frame: String, val service: String?, val until: Long)

  companion object {
    private const val TAG = "tag"
    private const val EVERY = 2_000L
    private const val LONGEST = 6 * 60_000L

    private val follows = ConcurrentHashMap<String, Follow>()

    /** Starts keeping a live alert's picture fresh from `frame`, fetched with the subscription `service`'s headers. */
    fun follow(context: Context, tag: String, frame: String, service: String?) {
      follows.putIfAbsent(tag, Follow(frame, service, SystemClock.elapsedRealtime() + LONGEST))

      try {
        context.startForegroundService(Intent(context, LivePictures::class.java).putExtra(TAG, tag))
      } catch (error: Exception) {
        // Android didn't let it start from here, so the alert keeps its first picture
        follows.remove(tag)
      }
    }

    /** Stops keeping an alert's picture fresh, once it's ended. */
    fun drop(tag: String) {
      follows.remove(tag)
    }
  }
}
