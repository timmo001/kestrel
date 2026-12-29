/**
 * Shows the worker's alerts and closes the ones that have expired, never both
 * at once. Chromium forgets a notification it's still putting up when the
 * ones showing are read meanwhile: it stays on the desktop, but a tap on it
 * does nothing and it's never closed.
 */
import { decodePushPayload } from "@timmo001/groundwork-pwa/push";
import type { PushNotificationOptions } from "@timmo001/groundwork-pwa/worker";

/** The parts of the worker's registration that alerts are shown and closed with. */
export interface AlertRegistration {
  readonly showNotification: (
    title: string,
    options?: PushNotificationOptions,
  ) => Promise<void>;
  readonly getNotifications: () => Promise<
    ReadonlyArray<{
      readonly tag: string;
      readonly data: unknown;
      readonly close: () => void;
    }>
  >;
}

export const shownAlerts = (registration: AlertRegistration) => {
  const showing = new Set<Promise<void>>();

  let reading: Promise<void> | undefined;
  let latest = "";

  /**
   * Shows an alert, after a read that's already going. It doesn't wait for
   * another alert, whose picture may be slow to come.
   */
  const show = (title: string, options?: PushNotificationOptions) => {
    latest = options?.tag ?? "";

    const shown = (reading ?? Promise.resolve())
      .then(() => registration.showNotification(title, options))
      .finally(() => showing.delete(shown));

    showing.add(shown);

    return shown;
  };

  /**
   * Closes the alerts whose `data.expires` has passed, once those on their way
   * are showing, but for the last of these: it has only just arrived, and a
   * push that shows nothing costs the site its push in some browsers. A
   * browser can't time a notification out itself.
   */
  const closeExpired = async () => {
    let arrived = false;

    while (showing.size > 0 || reading !== undefined) {
      if (showing.size > 0) arrived = true;

      await Promise.allSettled([...showing, reading]);
    }

    // Read after the wait, as another alert may have arrived during it
    const keep = arrived ? latest : undefined;

    reading = registration
      .getNotifications()
      .then((shown) => {
        const now = Date.now();

        for (const notification of shown) {
          const expires = Number(
            decodePushPayload(JSON.stringify(notification.data))?.data?.[
              "expires"
            ],
          );

          if (notification.tag !== keep && expires <= now) notification.close();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        reading = undefined;
      });

    await reading;
  };

  return { show, closeExpired };
};
