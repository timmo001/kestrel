/**
 * Loads one widget, with the job's id being the widget's. A tap's job and the
 * timer's are told apart by their namespaces.
 */
package dev.timmo.groundwork.widgets

import android.app.job.JobParameters
import android.app.job.JobService
import android.os.SystemClock
import android.util.Log
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

class ShellWidgetJobService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    if (params.jobNamespace == ShellWidgets.TIMER_NAMESPACE) return startTimed(params)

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

  private fun startTimed(params: JobParameters): Boolean {
    val id = params.jobId

    synchronized(ShellWidgets.lock) {
      // This turn is skipped while a tap's load is waiting or running
      if (ShellWidgets.pending(this, id) || timed[id]?.isAlive == true) return false

      Log.d(TAG, "Loading widget $id on its timer")
      timed[id] = Thread { loadTimed(params) }.apply { start() }
    }

    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    val id = params.jobId

    synchronized(ShellWidgets.lock) {
      // Nothing showed that a timed load was on, so the widget stays as it was
      if (params.jobNamespace == ShellWidgets.TIMER_NAMESPACE) {
        timed[id]?.interrupt()
        return false
      }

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

    // Never both at once, so a timed load ends first
    try {
      synchronized(ShellWidgets.lock) { timed[id] }?.join(ShellWidgets.LOAD_LIMIT_MS)
    } catch (stopped: InterruptedException) {
      return
    }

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

      // Null once the job is stopped, and `onStopJob` has dealt with the widget
      val result = await(id, task, deadline) ?: return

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

  /** One quiet load: no spinner, no alarm, and `loading` stays a tap's. */
  private fun loadTimed(params: JobParameters) {
    val id = params.jobId
    val context = applicationContext
    val store = WidgetStore(context)
    val ticket = synchronized(ShellWidgets.lock) { store.timedTicket(id) }
    val provider = ShellWidgets.info(context, id)?.let(ShellWidgets::provider) ?: return jobFinished(params, false)
    val task = FutureTask { provider.load(context, id, ticket.choice ?: WidgetChoice.All()) }
    val worker = Thread(task).apply { start() }
    val result = await(id, task, SystemClock.elapsedRealtime() + ShellWidgets.LOAD_LIMIT_MS)

    synchronized(ShellWidgets.lock) {
      if (result != null && !Thread.currentThread().isInterrupted) {
        store.finishTimed(id, ticket, result, System.currentTimeMillis())
        jobFinished(params, false)
        ShellWidgets.draw(context, id)
      }
    }

    // A load past its limit may still be running, and a tap's waits for this thread
    try {
      worker.join()
    } catch (stopped: InterruptedException) {
      Log.d(TAG, "Stopped waiting for widget $id's load")
    }
    // Removing the widget stops the job, so nothing above saw it go
    synchronized(ShellWidgets.lock) { store.clearRemoved(id) }
  }

  /** What [task] found, offline when it fails or passes [deadline], or null when interrupted. */
  private fun await(id: Int, task: FutureTask<WidgetLoad>, deadline: Long): WidgetLoad? =
    try {
      task.get((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
    } catch (stopped: InterruptedException) {
      task.cancel(true)
      null
    } catch (error: Exception) {
      task.cancel(true)
      Log.w(TAG, "Couldn't load widget $id", error)
      WidgetLoad.Offline
    }

  private companion object {
    const val TAG = "GroundworkWidgets"

    /** The thread loading each widget after a tap, only read under [ShellWidgets.lock]. */
    val runs = HashMap<Int, Thread>()

    /** Each widget's last timed load, only read under [ShellWidgets.lock]. */
    val timed = HashMap<Int, Thread>()
  }
}
