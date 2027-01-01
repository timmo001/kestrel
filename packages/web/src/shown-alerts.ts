/**
 * Shows the worker's alerts, reads the ones showing and closes those that
 * have expired, never showing and reading at once. Chromium forgets a
 * notification it's still putting up when the ones showing are read
 * meanwhile: it stays on the desktop, but a tap on it does nothing and it's
 * never closed.
 */
import { decodePushPayload } from "@timmo001/groundwork-pwa/push";
import type { PushNotificationOptions } from "@timmo001/groundwork-pwa/worker";

/** An alert the browser is showing. */
interface ShownAlert {
  readonly tag: string;
  readonly data: unknown;
  readonly close: () => void;
}

/** The parts of the worker's registration that alerts are shown and closed with. */
export interface AlertRegistration {
  readonly showNotification: (
    title: string,
    options?: PushNotificationOptions,
  ) => Promise<void>;
  readonly getNotifications: (filter?: {
    readonly tag: string;
  }) => Promise<ReadonlyArray<ShownAlert>>;
}

export const shownAlerts = (
  registration: AlertRegistration,
  now: () => number = Date.now,
) => {
  /** Whether an alert has passed its `data.expires`. */
  const expired = ({ data }: Pick<ShownAlert, "data">) =>
    Number(decodePushPayload(JSON.stringify(data))?.data?.["expires"]) <= now();

  const showing = new Set<Promise<void>>();

  let reading: Promise<void> | undefined;

  /** The tag of the last alert to arrive, which may not be the last shown. */
  let latest = "";

  /**
   * Shows an alert, after a read that's already going. It doesn't wait for
   * another alert. `servePush` shows one again once its picture has loaded,
   * as a data: address, which leaves out an alert that has expired: it may
   * have been closed since.
   */
  const show = (title: string, options?: PushNotificationOptions) => {
    const again = options?.image?.startsWith("data:") === true;

    const shown = (reading ?? Promise.resolve())
      .then(() =>
        again && expired({ data: options.data })
          ? undefined
          : registration.showNotification(title, options),
      )
      .finally(() => showing.delete(shown));

    showing.add(shown);

    return shown;
  };

  /**
   * Reads the alerts showing into `use`, once those on their way are up and
   * any other read is done. Alerts that arrive wait for `use` too, so what it
   * closes is never one of theirs. A show only ever waits for a read that has
   * started, so the two can't hold each other up.
   */
  const read = async <A>(
    use: (shown: ReadonlyArray<ShownAlert>, arrived: string | undefined) => A,
    filter?: { readonly tag: string },
  ): Promise<A> => {
    let waited = false;

    while (showing.size > 0 || reading !== undefined) {
      if (showing.size > 0) waited = true;

      await Promise.allSettled([...showing, reading]);
    }

    // Read after the wait, as another alert may have arrived during it
    const arrived = waited ? latest : undefined;

    const used = registration
      .getNotifications(filter)
      .then((shown) => use(shown, arrived));

    const done = () => {
      reading = undefined;
    };

    reading = used.then(done, done);

    return used;
  };

  /** The alerts showing with a tag, for `servePush`. */
  const getNotifications = (filter: { readonly tag: string }) =>
    read((shown) => shown, filter);

  /**
   * Closes the alerts whose `data.expires` has passed, but for the last to
   * arrive if it waited for one: it has only just arrived, and a push that
   * shows nothing costs the site its push in some browsers. A browser can't
   * time a notification out itself. A push gives the tag of the alert that
   * came with it, as `servePush` may hold one back and show a later one first.
   */
  const closeExpired = (arrived?: string) => {
    if (arrived !== undefined) latest = arrived;

    return read((shown, kept) => {
      for (const notification of shown)
        if (notification.tag !== kept && expired(notification))
          notification.close();
    }).catch(() => undefined);
  };

  return { show, getNotifications, closeExpired };
};
