/**
 * A tear model of `kestrel watch` against the server's event store: the
 * detector's tracks and a camera's own motion starting and ending, and the
 * connection dropping, after which watch starts again from what the server
 * says is active. A camera shows detected exactly while something on it
 * has started and not ended.
 *
 * @module
 */
import { BunServices } from "@effect/platform-bun";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import type { CameraEvent } from "@timmo001/kestrel-core";
import { ConfigProvider, Layer, ManagedRuntime, Stream } from "effect";
import { TestClock } from "effect/testing";
import { EventStore } from "../../server/src/EventStore.ts";
import { Sources } from "../../server/src/Sources.ts";
import { watcher, type CameraState } from "./watch.ts";

type Thing =
  | { readonly by: "kestrel"; readonly track: 1 | 2; readonly zone: "Drive" }
  | { readonly by: "camera"; readonly kind: "motion" | "PIR" };

type Act =
  | { op: "event"; camera: "a" | "b"; thing: Thing; active: boolean }
  | { op: "reconnect" };

interface State {
  /** What has started and not ended, by camera and thing, as the cameras saw it. */
  open: Array<string>;
}

const source = "front";

const eventOf = (action: Extract<Act, { op: "event" }>): CameraEvent => {
  const common = {
    source,
    camera: `${source}/${action.camera}`,
    active: action.active,
    time: "2026-12-04T14:04:01",
    receivedAt: "2026-12-04T14:04:01.000Z",
  };

  return action.thing.by === "kestrel"
    ? {
        ...common,
        kind: "person",
        by: "kestrel",
        track: action.thing.track,
        zone: action.thing.zone,
      }
    : { ...common, kind: action.thing.kind };
};

const keyOf = (action: Extract<Act, { op: "event" }>) =>
  `${action.camera}:${JSON.stringify(action.thing)}`;

const open = async (dataDir: string) => {
  const runtime = ManagedRuntime.make(
    EventStore.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(Sources, { kinds: [], changes: Stream.make([]) }),
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ KESTREL_STATE: dataDir }),
          ),
        ),
      ),
      Layer.provideMerge(TestClock.layer()),
      Layer.provide(BunServices.layer),
    ),
  );

  const store = await runtime.runPromise(EventStore);
  const watch = watcher({ cameras: [], kinds: [], zones: [] });
  const states = new Map<string, CameraState>();

  const show = (changes: ReturnType<typeof watch.event>) => {
    for (const change of changes) {
      if (change.type === "state") states.set(change.camera, change.state);
    }
  };

  return { runtime, store, watch, states, show };
};

type App = Awaited<ReturnType<typeof open>>;

const server = host<App, Act, null, Record<string, CameraState>>({
  open: (ctx) => open(ctx.dataDir),
  act: async (app, action) => {
    if (action.op === "reconnect") {
      app.show(
        app.watch.replace(await app.runtime.runPromise(app.store.active)),
      );

      return null;
    }

    const event = eventOf(action);

    await app.runtime.runPromise(app.store.publish(event));
    app.show(app.watch.event(event));

    return null;
  },
  observe: (app) => Object.fromEntries(app.states),
  close: (app) => app.runtime.dispose(),
});

const things: ReadonlyArray<Thing> = [
  { by: "kestrel", track: 1, zone: "Drive" },
  { by: "kestrel", track: 2, zone: "Drive" },
  { by: "camera", kind: "motion" },
  { by: "camera", kind: "PIR" },
];

export default test<Act, State, { server: typeof server }>({
  id: "cli-watch",
  maxSteps: 12,
  hosts: { server },
  state: () => ({ open: [] }),
  choices: (w): Array<Choice<Act>> => [
    ...(["a", "b"] as const).flatMap((camera) =>
      things.map((thing) => {
        const action = { op: "event" as const, camera, thing, active: true };

        return choice<Act>({
          ...action,
          active: !w.state.open.includes(keyOf(action)),
        });
      }),
    ),
    choice<Act>({ op: "reconnect" }, 2),
  ],
  act: (w, action) => {
    if (action.op === "event") {
      const key = keyOf(action);

      w.state.open = action.active
        ? [...w.state.open, key]
        : w.state.open.filter((each) => each !== key);
    }

    w.hosts.server.send(action);
  },
  check: (w) => {
    for (const camera of ["a", "b"]) {
      const shown = w.snapshots.server[`${source}/${camera}`] ?? "clear";
      const going = w.state.open.some((key) => key.startsWith(`${camera}:`));

      assert(
        shown === (going ? "detected" : "clear"),
        "shows-what-is-going",
        `camera ${camera} shows ${shown} with ${JSON.stringify(w.state.open)} going`,
      );
    }
  },
});
