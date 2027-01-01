/**
 * A tear model of the worker's alerts: pushes with and without a picture,
 * page loads and time passing, with each browser call and each picture's
 * download finishing when tear picks, in any order. However they fall, an
 * alert that hasn't expired is never lost, one that was closed never comes
 * back with its picture, and nothing waits for good.
 */
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  servePush,
  type ShellNotificationEvent,
  type ShellPushEvent,
} from "@timmo001/groundwork-pwa/worker";
import config from "../pwa.config.ts";
import { shownAlerts } from "./shown-alerts.ts";

/** Now, as the model's clock starts. */
const start = Date.UTC(2027, 0, 1, 12);

const minute = 60_000;

const tags = ["door", "yard"] as const;

type Act =
  | {
      op: "push";
      tag: (typeof tags)[number];
      minutes: number;
      picture: boolean;
    }
  | { op: "load" }
  | { op: "pass"; minutes: number }
  /** Finishes one of the browser's calls under way, counted from the oldest. */
  | { op: "finish"; call: number }
  | { op: "picture"; download: number; loads: boolean }
  /** Finishes everything under way, oldest first. */
  | { op: "settle" };

/** An alert as it was pushed. Its title is unique, unlike its tag. */
interface Pushed {
  readonly title: string;
  readonly tag: string;
  readonly expires: number;
  readonly picture: boolean;
}

interface Snap {
  readonly now: number;
  readonly calls: number;
  /** How many of the calls are alerts going up. */
  readonly shows: number;
  readonly downloads: number;
  /** The tags of the alerts whose pictures are going up. */
  readonly adding: ReadonlyArray<string>;
  /** The titles of the alerts the browser hasn't been asked to show yet. */
  readonly held: ReadonlyArray<string>;
  /** The pushes and page loads the worker hasn't finished with. */
  readonly waiting: number;
  readonly pushed: ReadonlyArray<Pushed>;
  /** Whether a page has loaded since the last push. */
  readonly loaded: boolean;
  /** The titles of the alerts the browser knows. */
  readonly known: ReadonlyArray<string>;
  /** The calls that began while one of the other kind was under way. */
  readonly overlaps: ReadonlyArray<string>;
  /** The alerts shown again after they were closed. */
  readonly returned: ReadonlyArray<string>;
}

/** Lets everything that can go on without the browser do so. */
const turn = () => new Promise<void>((done) => setImmediate(done));

/**
 * A browser that forgets the alerts still being put up when the ones showing
 * are read, as Chromium does. Alerts with the same tag replace each other in
 * the order they're shown.
 */
const browser = () => {
  const calls: Array<{
    kind: "show" | "read";
    /** The tag of the alert whose picture this call adds. */
    adds: string | undefined;
    finish: () => void;
  }> = [];

  const known = new Map<string, { title: string; data: unknown }>();
  const displayed = new Set<string>();
  const asked = new Set<string>();
  const closed = new Set<string>();
  const overlaps: Array<string> = [];
  const returned: Array<string> = [];

  /** Starts a call, which takes effect and is answered once it's finished. */
  const call = <A>(
    kind: "show" | "read",
    name: string,
    finish: () => A,
    adds?: string,
  ) => {
    if (calls.some((other) => other.kind !== kind)) overlaps.push(name);

    return new Promise<A>((resolve) => {
      calls.push({ kind, adds, finish: () => resolve(finish()) });
    });
  };

  const registration: Parameters<typeof shownAlerts>[0] = {
    showNotification: (title, options) => {
      const tag = options?.tag ?? "";

      if (closed.has(title)) returned.push(title);

      asked.add(title);
      known.set(tag, { title, data: options?.data });

      return call(
        "show",
        `show ${title}`,
        () => {
          displayed.add(tag);
        },
        options?.image === undefined ? undefined : tag,
      );
    },
    getNotifications: (filter) => {
      const seen = new Set(displayed);

      return call("read", `read ${filter?.tag ?? "all"}`, () => {
        for (const tag of known.keys()) if (!seen.has(tag)) known.delete(tag);

        return [...known].flatMap(([tag, { title, data }]) =>
          filter === undefined || tag === filter.tag
            ? [
                {
                  tag,
                  data,
                  close: () => {
                    closed.add(title);
                    known.delete(tag);
                    displayed.delete(tag);
                  },
                },
              ]
            : [],
        );
      });
    },
  };

  return { registration, calls, known, asked, overlaps, returned };
};

/** The worker's alerts, wired up as `sw.ts` does. */
const open = () => {
  const state = { now: start, waiting: 0, loaded: false };
  const pushed: Array<Pushed> = [];
  const downloads: Array<(loads: boolean) => void> = [];
  const listeners: Array<(event: ShellPushEvent) => void> = [];
  const shown = browser();
  const alerts = shownAlerts(shown.registration, () => state.now);
  const realFetch = globalThis.fetch;

  // `servePush` loads pictures with the global `fetch`
  globalThis.fetch = Object.assign(
    () =>
      new Promise<Response>((resolve, reject) => {
        downloads.push((loads) => {
          if (loads)
            resolve(
              new Response("picture", {
                headers: { "content-type": "image/png" },
              }),
            );
          else reject(new Error("The picture didn't load"));
        });
      }),
    { preconnect: () => undefined },
  );

  servePush(
    {
      location: { href: "https://kestrel.test/sw.js" },
      registration: {
        showNotification: alerts.show,
        getNotifications: alerts.getNotifications,
      },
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

  const waitUntil = (work: Promise<unknown>) => {
    const done = () => {
      state.waiting--;
    };

    state.waiting++;
    work.then(done, done);
  };

  const push = (tag: string, minutes: number, picture: boolean) => {
    const title = `${tag} ${pushed.length + 1}`;
    const expires = state.now + minutes * minute;

    pushed.push({ title, tag, expires, picture });
    state.loaded = false;

    const text = JSON.stringify({
      title,
      tag,
      data: { expires: String(expires) },
      image: picture ? "/picture.png" : undefined,
    });

    for (const listener of listeners)
      listener(
        Object.assign(new Event("push"), {
          data: { text: () => text },
          waitUntil,
        }),
      );

    waitUntil(alerts.closeExpired(tag));
  };

  const load = () => {
    state.loaded = true;
    waitUntil(alerts.closeExpired());
  };

  const close = () => {
    globalThis.fetch = realFetch;
  };

  return { state, pushed, downloads, shown, push, load, close };
};

type App = ReturnType<typeof open>;

const worker = host<App, Act, null, Snap>({
  open,
  act: async (app, action) => {
    switch (action.op) {
      case "push":
        app.push(action.tag, action.minutes, action.picture);
        break;
      case "load":
        app.load();
        break;
      case "pass":
        app.state.now += action.minutes * minute;
        break;
      case "finish":
        app.shown.calls.splice(action.call, 1)[0]?.finish();
        break;
      case "picture":
        app.downloads.splice(action.download, 1)[0]?.(action.loads);
        break;
      case "settle":
        while (app.shown.calls.length + app.downloads.length > 0) {
          app.shown.calls.shift()?.finish();
          app.downloads.shift()?.(true);
          await turn();
        }
    }

    return null;
  },
  settle: async () => {
    // A picture's body is read outside the microtask queue
    for (let turns = 0; turns < 3; turns++) await turn();
  },
  observe: ({ state, pushed, downloads, shown }) => ({
    ...state,
    calls: shown.calls.length,
    shows: shown.calls.filter(({ kind }) => kind === "show").length,
    downloads: downloads.length,
    adding: shown.calls.flatMap(({ adds }) => adds ?? []),
    held: pushed
      .map(({ title }) => title)
      .filter((title) => !shown.asked.has(title)),
    pushed: [...pushed],
    known: [...shown.known.values()].map(({ title }) => title),
    overlaps: [...shown.overlaps],
    returned: [...shown.returned],
  }),
  close: (app) => app.close(),
});

const always = [
  ...tags.flatMap((tag) =>
    // Expired already, soon to expire, and lasting longer than a run
    [-1, 1, 600].flatMap((minutes) =>
      [false, true].map((picture) =>
        // Only an alert that's still wanted gets as far as its picture
        choice<Act>(
          { op: "push", tag, minutes, picture },
          picture && minutes > 0 ? 3 : 1,
        ),
      ),
    ),
  ),
  choice<Act>({ op: "load" }, 4),
  choice<Act>({ op: "pass", minutes: 2 }, 3),
  choice<Act>({ op: "settle" }, 2),
];

/** An alert that arrives expired, with each of these tags. */
const expiredWith = (
  weight: number,
  wanted: (tag: (typeof tags)[number]) => boolean,
) =>
  tags.flatMap((tag) =>
    wanted(tag)
      ? [choice<Act>({ op: "push", tag, minutes: -1, picture: false }, weight)]
      : [],
  );

/**
 * As a picture goes up, an alert with its tag is held back but one with
 * another tag isn't, so they're shown out of order. Few runs get there by
 * chance, so each step towards it is made likelier: two that arrive expired,
 * then nothing more until everything has settled.
 */
const outOfOrder = ({ adding, held, pushed }: Snap): Array<Choice<Act>> => {
  if (adding.length === 0) return [];

  if (held.length === 0) return expiredWith(200, (tag) => adding.includes(tag));

  return held.includes(pushed.at(-1)?.title ?? "")
    ? expiredWith(200, (tag) => !adding.includes(tag))
    : [choice<Act>({ op: "settle" }, 200)];
};

/**
 * An alert may be up before an older one with another tag, which is also rare
 * by chance: one more arrives expired beside one going up, then goes up first.
 * Not beside one with a picture, as it would be closed before its picture.
 */
const overtaking = ({
  adding,
  downloads,
  pushed,
  shows,
}: Snap): Array<Choice<Act>> => {
  const newest = pushed.at(-1);

  if (adding.length + downloads > 0 || shows === 0) return [];

  if (newest === undefined || newest.picture) return [];

  return shows === 1
    ? expiredWith(20, (tag) => tag !== newest.tag)
    : [choice<Act>({ op: "finish", call: shows - 1 }, 60)];
};

/** The first few of what's under way, by place. */
const places = (count: number) =>
  Array.from({ length: Math.min(count, 3) }, (_, place) => place);

export default test<Act, undefined, { worker: typeof worker }>({
  id: "web-shown-alerts",
  maxSteps: 40,
  concurrency: 2,
  hosts: { worker },
  choices: ({ snapshots: { worker: now } }): Array<Choice<Act>> => [
    ...always,
    ...outOfOrder(now),
    ...overtaking(now),
    ...places(now.calls).map((call) => choice<Act>({ op: "finish", call }, 40)),
    ...places(now.downloads).flatMap((download) => [
      choice<Act>({ op: "picture", download, loads: true }, 40),
      choice<Act>({ op: "picture", download, loads: false }, 2),
    ]),
  ],
  act: (w, action) => {
    w.hosts.worker.send(action);
  },
  check: ({ snapshots: { worker: now } }) => {
    assert(
      now.overlaps.length === 0,
      "shows-and-reads-apart",
      `began during the other: ${now.overlaps.join(", ")}`,
    );
    assert(
      now.returned.length === 0,
      "closed-stays-closed",
      `shown again once closed: ${now.returned.join(", ")}`,
    );

    if (now.calls + now.downloads > 0) return;

    assert(
      now.waiting === 0,
      "nothing-waits-for-good",
      `${now.waiting} still waiting with nothing under way`,
    );

    const knows = `the browser knows ${now.known.join(", ") || "none"}`;

    // A newer alert with the same tag takes an older one's place
    for (const { title, expires } of new Map(
      now.pushed.map((alert) => [alert.tag, alert]),
    ).values())
      assert(
        expires <= now.now || now.known.includes(title),
        "unexpired-alert-kept",
        `${title} is lost: ${knows}`,
      );

    const newest = now.pushed.at(-1);

    // A page that loads later may close it
    assert(
      newest === undefined || now.loaded || now.known.includes(newest.title),
      "newest-alert-kept",
      `${newest?.title} was closed as it arrived: ${knows}`,
    );
  },
});
