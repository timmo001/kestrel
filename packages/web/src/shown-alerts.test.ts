/**
 * Checks what nobody would notice until they tapped an alert and nothing
 * happened: an alert the browser forgets as expired ones are closed beside
 * it, one closed as it arrives, an expired one that's never closed or that
 * comes back, and alerts that wait on a read that waits on them.
 */
import { expect, test } from "bun:test";
import {
  servePush,
  type ShellNotificationEvent,
  type ShellPushEvent,
} from "@timmo001/groundwork-pwa/worker";
import config from "../pwa.config.ts";
import { shownAlerts } from "./shown-alerts.ts";

const pause = (millis: number) =>
  new Promise<void>((done) => setTimeout(done, millis));

/**
 * A browser that forgets the alerts still being put up when the ones showing
 * are read, as Chromium does. One with an image takes longer to show.
 */
const browser = () => {
  const known = new Map<string, unknown>();
  const displayed = new Set<string>();

  const alerts = shownAlerts({
    showNotification: async (_title, options) => {
      const tag = options?.tag ?? "";

      if (options?.image !== undefined) await pause(20);

      known.set(tag, options?.data);
      await pause(2);
      displayed.add(tag);
    },
    getNotifications: async (filter) => {
      const seen = new Set(displayed);

      await pause(2);

      for (const tag of known.keys()) if (!seen.has(tag)) known.delete(tag);

      return [...known].flatMap(([tag, data]) =>
        filter === undefined || tag === filter.tag
          ? [
              {
                tag,
                data,
                close: () => {
                  known.delete(tag);
                  displayed.delete(tag);
                },
              },
            ]
          : [],
      );
    },
  });

  /** A push of an alert that expires `left` milliseconds from now. */
  const push = (tag: string, left: number, image?: string) => {
    const data = {
      title: tag,
      tag,
      data: { expires: String(Date.now() + left) },
    };

    return Promise.all([
      alerts.show(
        tag,
        image === undefined ? { tag, data } : { tag, data, image },
      ),
      alerts.closeExpired(tag),
    ]);
  };

  return { ...alerts, push, known };
};

const minute = 60_000;

test("an alert is still known once expired ones are closed beside it", async () => {
  const { push, closeExpired, known } = browser();

  await push("plain", minute);
  await Promise.all([
    push("pictured", minute, "picture"),
    push("next", minute),
  ]);

  // One that arrives as a page's load is reading the ones showing
  const load = closeExpired();

  await Promise.all([load, push("during", minute)]);

  expect([...known.keys()].toSorted()).toEqual([
    "during",
    "next",
    "pictured",
    "plain",
  ]);
});

test("an alert that arrives expired stays until the next push, which closes it", async () => {
  const { push, known } = browser();

  await push("timed out", -1);

  expect([...known.keys()]).toEqual(["timed out"]);

  await push("next", minute);

  expect([...known.keys()]).toEqual(["next"]);
});

test("the last of two alerts that arrive expired together stays", async () => {
  const { push, known } = browser();

  // The first's picture holds it up, so both closes start as it shows
  await Promise.all([push("pictured", -1, "picture"), push("last", -1)]);

  expect([...known.keys()]).toEqual(["last"]);
});

test("alerts, their pictures and the reads between never wait on each other for good", async () => {
  const { show, getNotifications, closeExpired, known } = browser();

  const listeners: Array<(event: ShellPushEvent) => void> = [];

  servePush(
    {
      location: { href: "https://kestrel.test/sw.js" },
      registration: { showNotification: show, getNotifications },
      clients: { matchAll: async () => [], openWindow: async () => null },
      addEventListener: (
        ...[type, listener]:
          | ["push", (event: ShellPushEvent) => void]
          | ["notificationclick", (event: ShellNotificationEvent) => void]
      ) => {
        if (type === "push") listeners.push(listener);
      },
    },
    config,
  );

  const pushed: Array<Promise<unknown>> = [];

  for (const tag of ["first", "second", "first", "third"]) {
    const text = JSON.stringify({
      title: tag,
      tag,
      image: "data:image/png;base64,AAAA",
      data: { expires: String(Date.now() + minute) },
    });

    for (const listener of listeners)
      listener(
        Object.assign(new Event("push"), {
          data: { text: () => text },
          waitUntil: (work: Promise<unknown>) => {
            pushed.push(work);
          },
        }),
      );

    pushed.push(closeExpired());
    await pause(1);
  }

  // A deadlock would run out the test's time here
  await Promise.all(pushed);

  expect([...known.keys()].toSorted()).toEqual(["first", "second", "third"]);
});

test("an alert closed as expired doesn't come back with its picture", async () => {
  const { show, getNotifications, closeExpired, known } = browser();

  const data = {
    title: "brief",
    tag: "brief",
    data: { expires: String(Date.now() + 20) },
  };

  await show("brief", { tag: "brief", data });

  // Still showing as its picture loads, then closed just before it's added
  expect(await getNotifications({ tag: "brief" })).toHaveLength(1);
  await pause(30);

  await Promise.all([
    closeExpired(),
    show("brief", { tag: "brief", data, image: "data:image/png;base64,AAAA" }),
  ]);

  expect(known.size).toBe(0);
});

test("a page's load closes the expired alerts", async () => {
  const { push, closeExpired, known } = browser();

  await push("timed out", -1);
  await closeExpired();

  expect(known.size).toBe(0);
});
