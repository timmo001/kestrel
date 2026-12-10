/**
 * Keeps a live alert's picture fresh: while what set it off is still in
 * view, a fresh frame from the camera every 2 seconds, until the alert
 * expires, and for 10 minutes at most, the server's own longest for a live
 * alert. It runs as a foreground service on a live alert's own
 * notification, so it adds none of its own, moving onto another live alert
 * when its own stops being live, and stops once no alert is live. A push
 * that Android doesn't let start it leaves the alert with its first
 * picture.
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
    val last = front
    // It stays on its alert while that's live, else moves onto the one starting
    val tag = last?.takeIf { follows.containsKey(it) } ?: intent?.getStringExtra(TAG) ?: last ?: ""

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

    // Moving onto another notification takes the last one away, so it's posted again on its own once that's done
    if (last != null && last != tag) main.postDelayed({ PushService.again(this, last, anyway = true) }, 1_000)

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
    private const val LONGEST = 10 * 60_000L

    private val follows = ConcurrentHashMap<String, Follow>()

    /**
     * Starts keeping a live alert's picture fresh from `frame`, fetched with
     * the subscription `service`'s headers, for the `remaining` milliseconds
     * until it expires, where the server said.
     */
    fun follow(context: Context, tag: String, frame: String, service: String?, remaining: Long?) {
      val until = SystemClock.elapsedRealtime() + minOf(remaining ?: LONGEST, LONGEST)

      follows.putIfAbsent(tag, Follow(frame, service, until))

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
