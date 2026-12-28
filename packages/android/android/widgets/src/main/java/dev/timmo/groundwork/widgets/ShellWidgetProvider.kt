/**
 * The base of an app's widget. The app writes [ShellWidgetProvider.load] and
 * [ShellWidgetProvider.render] and declares the receiver; this keeps each
 * widget drawn and loads it in [ShellWidgetJobService].
 */
package dev.timmo.groundwork.widgets

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Bundle
import android.os.PersistableBundle
import android.os.SystemClock
import android.util.Log
import android.util.SizeF
import android.widget.RemoteViews
import dev.timmo.groundwork.shell.ShellTheme
import kotlin.time.Duration

abstract class ShellWidgetProvider : AppWidgetProvider() {
  /**
   * How often each placed widget loads by itself, such as `15.minutes`, or
   * null, the default, for only when asked. 15 minutes is the shortest, and
   * Android may run it later, such as while the phone is idle. A timed load
   * shows no spinner and runs with nobody looking, so keep [load] light on a
   * server.
   */
  open val refreshEvery: Duration? = null

  /**
   * Gets the content for [choice]. Runs in the background and may block, for
   * no longer than [ShellWidgets.LOAD_LIMIT_MS] before it counts as offline.
   * Keep pictures with [WidgetStore.write].
   */
  abstract fun load(context: Context, id: Int, choice: WidgetChoice): WidgetLoad

  /** Draws the widget at one size, usually inside [WidgetFrame]. */
  abstract fun render(widget: WidgetRender): RemoteViews

  /**
   * Content for the widget picker's live preview on Android 15 and later,
   * such as samples or what was last kept, drawn by [render].
   */
  open fun preview(context: Context): String? = null

  /** Loads every one of this widget again, such as after a push. */
  fun refresh(context: Context) {
    val manager = AppWidgetManager.getInstance(context) ?: return

    manager.getAppWidgetIds(ComponentName(context, javaClass)).forEach { ShellWidgets.refresh(context, it) }
  }

  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      ACTION_REFRESH ->
        ShellWidgets.refresh(context, intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0))
      ShellTheme.ACTION_CHANGED -> {
        val manager = AppWidgetManager.getInstance(context) ?: return

        manager.getAppWidgetIds(ComponentName(context, javaClass)).forEach { ShellWidgets.draw(context, it) }
        WidgetPreview.publish(context, this)
      }
      else -> super.onReceive(context, intent)
    }
  }

  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    ids.forEach { ShellWidgets.update(context, it) }
    WidgetPreview.publishMissing(context, this)
  }

  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
    ShellWidgets.draw(context, id)
  }

  override fun onDeleted(context: Context, ids: IntArray) {
    ShellWidgets.remove(context, ids)
  }

  override fun onRestored(context: Context, oldIds: IntArray, newIds: IntArray) {
    ShellWidgets.restore(context, oldIds, newIds)
  }

  companion object {
    internal const val ACTION_REFRESH = "dev.timmo.groundwork.widgets.action.REFRESH"
  }
}

/** Everything that reads and draws a widget, under one lock so it ends on the latest. */
internal object ShellWidgets {
  const val LOAD_LIMIT_MS = 30_000L
  private const val START_LIMIT_MS = 15_000L
  const val ASKED = "asked"
  private const val NAMESPACE = "groundwork.widgets"
  // Apart from the taps' jobs, so neither replaces nor cancels the other
  const val TIMER_NAMESPACE = "groundwork.widgets.timer"
  private const val TAG = "GroundworkWidgets"

  val lock = Any()

  /** Draws a widget, sets its timer, and loads it when it never has been. */
  fun update(context: Context, id: Int): Unit = synchronized(lock) {
    val state = WidgetStore(context).state(id)

    info(context, id)?.let { setTimer(context, it, id) }

    if (state.status == WidgetStatus.NeverLoaded && !state.loading) refresh(context, id) else draw(context, id)
  }

  fun refresh(context: Context, id: Int): Unit = synchronized(lock) {
    val info = info(context, id) ?: return
    val store = WidgetStore(context)

    setTimer(context, info, id)

    if (needsSetup(info, store.choice(id))) return draw(context, id)

    val running = store.state(id).loading && pending(context, id)

    store.ask(id)

    if (!online(context) || !executing(context, id) && held(context)) {
      cancel(context, id)
      store.stop(id)
    } else if (!running && !schedule(context, id)) {
      store.stop(id)
    }

    draw(context, id)
  }

  /**
   * Schedules the load, expedited unless Android refuses that. Android can take
   * a job and never run it, or kill the app while it runs, so an alarm stays
   * until the load has ended.
   */
  fun schedule(context: Context, id: Int): Boolean {
    val asked = SystemClock.elapsedRealtime()
    val job = { expedited: Boolean ->
      loadJob(context, id)
        .setExtras(PersistableBundle().apply { putLong(ASKED, asked) })
        .setExpedited(expedited)
        // An expedited job can't have a deadline
        .apply { if (!expedited) setOverrideDeadline(START_LIMIT_MS) }
        .build()
    }
    val scheduler = scheduler(context)

    val scheduled =
      scheduler.schedule(job(true)) == JobScheduler.RESULT_SUCCESS ||
        scheduler.schedule(job(false)) == JobScheduler.RESULT_SUCCESS

    if (scheduled) expect(context, id, asked)

    return scheduled
  }

  /** A widget's load, for a tap's job or a timer's. */
  private fun loadJob(context: Context, id: Int): JobInfo.Builder =
    JobInfo.Builder(id, ComponentName(context, ShellWidgetJobService::class.java))
      // Not the plain "any network", which needs one that reaches the internet
      .setRequiredNetwork(
        NetworkRequest.Builder()
          .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
          .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
          .build(),
      )

  /** Sets the widget's timer to what its provider asks for. */
  private fun setTimer(context: Context, info: AppWidgetProviderInfo, id: Int) {
    val timers = scheduler(context, TIMER_NAMESPACE)
    val every =
      provider(info)?.refreshEvery?.takeUnless { needsSetup(info, WidgetStore(context).choice(id)) }
        ?: return timers.cancel(id)
    val interval = every.inWholeMilliseconds.coerceAtLeast(JobInfo.getMinPeriodMillis())

    // Scheduling it again would restart the period
    if (timers.getPendingJob(id)?.intervalMillis == interval) return

    // With the default flex, the whole period, Android may run it at once and
    // then twice back to back
    timers.schedule(loadJob(context, id).setPeriodic(interval, interval / 3).build())
  }

  /** Ends the wait for a load whose job isn't running by now. */
  fun overdue(context: Context, id: Int, asked: Long): Unit = synchronized(lock) {
    val job = scheduler(context).getPendingJob(id)

    // A newer load's job, which has an alarm of its own
    if (job != null && job.extras.getLong(ASKED) != asked) return
    // Still going, so look again later
    if (executing(context, id)) return expect(context, id, asked)

    cancel(context, id)
    WidgetStore(context).stop(id)
    draw(context, id)
  }

  /** Sets the alarm for the load asked for at [asked], over any the widget had. */
  fun expect(context: Context, id: Int, asked: Long) {
    // Inexact, so it needs no permission
    context.getSystemService(AlarmManager::class.java)
      .set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + START_LIMIT_MS, alarm(context, id, asked))
  }

  /** Takes away the alarm, as the load has ended. */
  fun ended(context: Context, id: Int) {
    context.getSystemService(AlarmManager::class.java).cancel(alarm(context, id))
  }

  fun draw(context: Context, id: Int): Unit = synchronized(lock) {
    val manager = AppWidgetManager.getInstance(context) ?: return
    val info = info(context, id) ?: return
    val provider = provider(info) ?: return
    val state = WidgetStore(context).state(id)
    val palette = WidgetPalette.of(context)
    val pictures = WidgetPictures.of(context)
    // A load that was lost with its job leaves no spinner behind
    val loading = state.loading && pending(context, id)

    try {
      val views =
        sizes(context, manager.getAppWidgetOptions(id), info).associateWith { size ->
          provider.render(
            WidgetRender(
              context,
              id,
              size,
              state.choice ?: WidgetChoice.All(),
              state.status,
              state.content,
              state.loadedAt,
              loading,
              palette,
              pictures,
              needsSetup(info, state.choice),
              info,
            ),
          )
        }

      manager.updateAppWidget(id, views.values.singleOrNull() ?: RemoteViews(views))
    } catch (error: Exception) {
      Log.e(TAG, "Couldn't draw widget $id", error)
    }
  }

  fun remove(context: Context, ids: IntArray) = synchronized(lock) {
    ids.forEach { forget(context, it) }
    WidgetStore(context).remove(ids)
  }

  fun restore(context: Context, oldIds: IntArray, newIds: IntArray) = synchronized(lock) {
    oldIds.forEach { forget(context, it) }
    WidgetStore(context).restore(oldIds, newIds)
    newIds.forEach { refresh(context, it) }
  }

  fun provider(info: AppWidgetProviderInfo): ShellWidgetProvider? =
    runCatching {
      Class.forName(info.provider.className).getDeclaredConstructor().newInstance() as? ShellWidgetProvider
    }.getOrNull()

  fun info(context: Context, id: Int): AppWidgetProviderInfo? =
    AppWidgetManager.getInstance(context)?.getAppWidgetInfo(id)
      ?.takeIf { it.provider.packageName == context.packageName }

  private fun needsSetup(info: AppWidgetProviderInfo, choice: WidgetChoice?): Boolean =
    choice == null &&
      info.configure != null &&
      info.widgetFeatures and AppWidgetProviderInfo.WIDGET_FEATURE_CONFIGURATION_OPTIONAL == 0

  private fun scheduler(context: Context, namespace: String = NAMESPACE): JobScheduler =
    context.getSystemService(JobScheduler::class.java).forNamespace(namespace)

  /** Whether a tap's load is waiting or running. */
  fun pending(context: Context, id: Int): Boolean = scheduler(context).getPendingJob(id) != null

  private fun executing(context: Context, id: Int) =
    scheduler(context).getPendingJobReason(id) == JobScheduler.PENDING_JOB_REASON_EXECUTING

  private fun cancel(context: Context, id: Int) {
    scheduler(context).cancel(id)
    ended(context, id)
  }

  /** Takes away the load and the timer of a widget that's gone. */
  private fun forget(context: Context, id: Int) {
    cancel(context, id)
    scheduler(context, TIMER_NAMESPACE).cancel(id)
  }

  /** One alarm per widget: [asked] isn't part of what tells them apart. */
  private fun alarm(context: Context, id: Int, asked: Long = 0): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      id,
      Intent(context, ShellWidgetOverdueReceiver::class.java)
        .addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        .putExtra(ASKED, asked),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  /** Whether Android would take the job and then hold it back for good. */
  private fun held(context: Context): Boolean {
    if (context.getSystemService(ActivityManager::class.java).isBackgroundRestricted) return true

    val connectivity = context.getSystemService(ConnectivityManager::class.java)

    // Data Saver
    return connectivity.restrictBackgroundStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED &&
      connectivity.isActiveNetworkMetered
  }

  private fun online(context: Context): Boolean {
    val connectivity = context.getSystemService(ConnectivityManager::class.java)

    // The active network reads as none when Android holds it back from an app
    // in the background, which the job itself is let through
    @Suppress("DEPRECATION")
    return connectivity.allNetworks.any {
      connectivity.getNetworkCapabilities(it)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }
  }

  private fun sizes(context: Context, options: Bundle, info: AppWidgetProviderInfo): List<SizeF> {
    val listed =
      options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, SizeF::class.java).orEmpty()

    if (listed.isNotEmpty()) return listed.distinct().take(16)

    // Portrait is the narrowest and tallest, landscape the widest and shortest
    val between =
      listOf(
        SizeF(
          options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).toFloat(),
          options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).toFloat(),
        ),
        SizeF(
          options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH).toFloat(),
          options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT).toFloat(),
        ),
      ).filter { it.width > 0 && it.height > 0 }.distinct()

    if (between.isNotEmpty()) return between

    val density = context.resources.displayMetrics.density

    return listOf(SizeF(info.minWidth / density, info.minHeight / density))
  }
}
