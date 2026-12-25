/** Loads one widget, with the job's id being the widget's. */
package dev.timmo.groundwork.widgets

import android.app.job.JobParameters
import android.app.job.JobService
import android.os.SystemClock
import android.util.Log
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

class ShellWidgetJobService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    val id = params.jobId
    val run = Thread { load(params) }

    Log.d(TAG, "Loading widget $id, ${SystemClock.elapsedRealtime() - params.extras.getLong(ShellWidgets.ASKED)} ms after it was asked for")
    synchronized(ShellWidgets.lock) {
      // A killed app never gets `onStopJob`, so the alarm outlasts the start
      ShellWidgets.expect(this, id, params.extras.getLong(ShellWidgets.ASKED))
      runs[id] = run
    }
    run.start()

    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    val id = params.jobId

    synchronized(ShellWidgets.lock) {
      runs.remove(id)?.interrupt()

      // Cancelled by the app: replaced or removed, and already dealt with. The
      // alarm may be a newer load's by now.
      if (params.stopReason != JobParameters.STOP_REASON_CANCELLED_BY_APP) {
        ShellWidgets.ended(this, id)
        WidgetStore(this).stop(id)
        ShellWidgets.draw(this, id)
      }
    }

    // Never later: the spinner ends now, and a tap tries again
    return false
  }

  private fun load(params: JobParameters) {
    val id = params.jobId
    val context = applicationContext
    val store = WidgetStore(context)
    val deadline = SystemClock.elapsedRealtime() + ShellWidgets.LOAD_LIMIT_MS
    var again = false

    while (true) {
      val ticket = synchronized(ShellWidgets.lock) {
        if (runs[id] !== Thread.currentThread()) return
        store.ticket(id)
      } ?: break
      val provider = ShellWidgets.info(context, id)?.let(ShellWidgets::provider) ?: break
      val task = FutureTask { provider.load(context, id, ticket.choice ?: WidgetChoice.All()) }

      Thread(task).start()

      val result =
        try {
          task.get((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
        } catch (stopped: InterruptedException) {
          // The job was stopped, and `onStopJob` has dealt with the widget
          task.cancel(true)
          return
        } catch (error: Exception) {
          task.cancel(true)
          Log.w(TAG, "Couldn't load widget $id", error)
          WidgetLoad.Offline
        }

      val finish = synchronized(ShellWidgets.lock) {
        if (runs[id] !== Thread.currentThread()) return
        store.finish(id, ticket, result, System.currentTimeMillis())
      }

      again = finish == WidgetFinish.Again
      if (!again || SystemClock.elapsedRealtime() >= deadline) break
    }

    synchronized(ShellWidgets.lock) {
      if (!runs.remove(id, Thread.currentThread())) return

      jobFinished(params, false)
      ShellWidgets.ended(context, id)
      // Still wanted, and out of time: the next job takes it
      if (again && !ShellWidgets.schedule(context, id)) store.stop(id)
      ShellWidgets.draw(context, id)
    }
  }

  private companion object {
    const val TAG = "GroundworkWidgets"

    /** The thread loading each widget, only read under [ShellWidgets.lock]. */
    val runs = HashMap<Int, Thread>()
  }
}
