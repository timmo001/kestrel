/**
 * Checks what nobody would notice until they tapped an alert and nothing
 * happened: an alert the browser forgets as expired ones are closed beside
 * it, one closed as it arrives, and an expired one that's never closed.
 */
import { expect, test } from "bun:test";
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
    getNotifications: async () => {
      const seen = new Set(displayed);

      await pause(2);

      for (const tag of known.keys()) if (!seen.has(tag)) known.delete(tag);

      return [...known].map(([tag, data]) => ({
        tag,
        data,
        close: () => {
          known.delete(tag);
          displayed.delete(tag);
        },
      }));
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
      alerts.closeExpired(),
    ]);
  };

  return { push, closeExpired: alerts.closeExpired, known };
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

test("a page's load closes the expired alerts", async () => {
  const { push, closeExpired, known } = browser();

  await push("timed out", -1);
  await closeExpired();

  expect(known.size).toBe(0);
});
