/**
 * The service worker, bundled to `sw.js` by `buildPwa`: keeps the app shell
 * so the app starts offline, and shows the server's pushes as notifications.
 * It also hands each pushed alert to one open page, so the page can play
 * its sound, and closes the alerts that have expired. Each build's worker carries its own version, so it replaces the
 * last one and its cache, and takes over open pages by itself.
 */
import { decodePushPayload } from "@timmo001/groundwork-pwa/push";
import {
  networkFirst,
  servePush,
  serveShell,
  type PushWorkerScope,
  type ShellWorkerScope,
} from "@timmo001/groundwork-pwa/worker";
import config from "../pwa.config.ts";
import { alertMessageType, type AlertMessage } from "./alert-message.ts";

declare const self: ShellWorkerScope & PushWorkerScope;

/** The worker's open pages, which an alert's kind is posted to. */
declare const clients: {
  readonly matchAll: (options: {
    readonly type: "window";
    readonly includeUncontrolled: boolean;
  }) => Promise<
    ReadonlyArray<{
      readonly focused: boolean;
      readonly visibilityState: DocumentVisibilityState;
      readonly postMessage: (message: AlertMessage) => void;
    }>
  >;
};

/** The worker's registration, whose notifications expired alerts are closed from. */
declare const registration: {
  readonly getNotifications: () => Promise<
    ReadonlyArray<{
      readonly tag: string;
      readonly data: unknown;
      readonly close: () => void;
    }>
  >;
};

const resolve = (path: string) => new URL(path, self.location.href).href;

// The server's own routes are live, so they always go to the network rather
// than being answered from the cache
const live = ["api/", "go2rtc/", "push/"].map(resolve);

// The page's script and styles come from the network first, like the page,
// so a page from a new release never starts with the last one's bundle. The
// cached copies only start the app offline
const bundle = ["index.js", "index.css"].map(resolve);

serveShell(self, config, {
  routes: [
    ({ request }) =>
      live.some((prefix) => request.url.startsWith(prefix))
        ? fetch(request)
        : undefined,
    ({ request }, cache) =>
      request.method === "GET" && bundle.includes(request.url)
        ? networkFirst(cache, request)
        : undefined,
  ],
});

servePush(self, config);

/**
 * Closes the alerts whose `data.expires` has passed, but for the one with
 * `keep`'s tag, which a push is showing now. A browser can't time a
 * notification out, and a push that shows nothing costs the site its push
 * in some browsers, so this runs as each push arrives and as the app's
 * pages load, rather than at each alert's expiry.
 */
const closeExpired = (keep?: string) =>
  registration.getNotifications().then((shown) => {
    const now = Date.now();

    for (const notification of shown) {
      const expires = Number(
        decodePushPayload(JSON.stringify(notification.data))?.data?.["expires"],
      );

      if (notification.tag !== keep && expires <= now) notification.close();
    }
  });

/** When the app's pages last closed expired alerts, so it's once a minute at most. */
let lastClosed = 0;

self.addEventListener("fetch", (event) => {
  const now = Date.now();

  if (now - lastClosed < 60_000) return;

  lastClosed = now;
  event.waitUntil(closeExpired());
});

self.addEventListener("push", (event) => {
  const payload = decodePushPayload(event.data?.text() ?? "");

  event.waitUntil(closeExpired(payload?.ongoing?.id ?? payload?.tag));
});

// One page plays the sound, so two open tabs don't play it twice: the one
// in front, else one that's showing, else any
self.addEventListener("push", (event) => {
  const kind = decodePushPayload(event.data?.text() ?? "")?.data?.["kind"];

  if (kind === undefined) return;

  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((pages) => {
        const page =
          pages.find(({ focused }) => focused) ??
          pages.find(({ visibilityState }) => visibilityState === "visible") ??
          pages[0];

        page?.postMessage({ type: alertMessageType, kind });
      }),
  );
});
