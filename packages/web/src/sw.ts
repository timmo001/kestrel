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
import { shownAlerts, type AlertRegistration } from "./shown-alerts.ts";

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

/** The worker's registration, which alerts are shown and closed with. */
declare const registration: AlertRegistration & PushWorkerScope["registration"];

const resolve = (path: string) => new URL(path, self.location.href).href;

// The server's own routes are live, so the browser fetches them itself,
// never from the cache. A worker that fetched them would hold a closed
// page's event stream open, and after six the next page waits for a
// connection
const live = ["api/", "go2rtc/", "push/"].map(resolve);

// The page's script and styles come from the network first, like the page,
// so a page from a new release never starts with the last one's bundle. The
// cached copies only start the app offline
const bundle = ["index.js", "index.css"].map(resolve);

// Expired alerts are closed as each push arrives and as the app's pages load,
// rather than at each alert's expiry, which would take a push of its own
const alerts = shownAlerts(registration);

/** When the app's pages last closed expired alerts, so it's once a minute at most. */
let lastClosed = 0;

// Fetch listeners run in the order they're added: this one sees every
// request, so it comes before the one that stops at the live routes
self.addEventListener("fetch", (event) => {
  const now = Date.now();

  if (now - lastClosed < 60_000) return;

  lastClosed = now;
  event.waitUntil(alerts.closeExpired());
});

// Stops `serveShell`'s listener, which would answer from the shell's cache.
// With no listener answering, the browser makes the request itself
self.addEventListener("fetch", (event) => {
  if (live.some((prefix) => event.request.url.startsWith(prefix)))
    event.stopImmediatePropagation();
});

serveShell(self, config, {
  routes: [
    ({ request }, cache) =>
      request.method === "GET" && bundle.includes(request.url)
        ? networkFirst(cache, request)
        : undefined,
  ],
});

servePush(
  {
    location: self.location,
    clients: self.clients,
    addEventListener: self.addEventListener.bind(self),
    registration: {
      showNotification: alerts.show,
      getNotifications: alerts.getNotifications,
    },
  },
  config,
);

// Added after `servePush`'s listener, so the push's own alert is on its way
self.addEventListener("push", (event) => {
  const payload = decodePushPayload(event.data?.text() ?? "");

  // The tag `servePush` shows it with. A push that only closes has none
  const arrived =
    payload === undefined || payload.ongoing?.cancel === true
      ? undefined
      : (payload.ongoing?.id ?? payload.tag ?? "");

  event.waitUntil(alerts.closeExpired(arrived));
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
