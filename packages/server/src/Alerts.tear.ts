/**
 * A tear model of a camera's live alerts: starts and ends from the detector
 * in two zones, time passing on a test clock, and a camera picture that
 * takes a few seconds to arrive, as a real one does. A live alert is never
 * sent already expired, and one whose time is up gets its quiet end.
 *
 * @module
 */
import { BunServices } from "@effect/platform-bun";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import type { CameraEvent } from "@timmo001/kestrel-core";
import type { PushPayload } from "@timmo001/groundwork-pwa/push";
import {
  Clock,
  ConfigProvider,
  Effect,
  Layer,
  ManagedRuntime,
  Queue,
  Ref,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { AlertPictures } from "./AlertPictures.ts";
import { Alerts } from "./Alerts.ts";
import { Attention } from "./Attention.ts";
import { EventStore } from "./EventStore.ts";
import { Jobs } from "./Jobs.ts";
import { Push } from "./Push.ts";
import { Sources } from "./Sources.ts";

/** How long the camera's picture takes. */
const pictureTakes = 3_000;

type Kind = "person" | "vehicle" | "motion";

type Act =
  | {
      op: "event";
      kind: Kind;
      zone: "Drive" | "Door";
      track: 1 | 2;
      active: boolean;
    }
  | { op: "wait"; seconds: number };

interface Sent {
  readonly at: number;
  readonly payload: PushPayload;
}

interface Snap {
  readonly now: number;
  readonly sent: ReadonlyArray<Sent>;
}

const camera = "reolink-front-door/1";

const open = async (dataDir: string) => {
  const events = Effect.runSync(Queue.unbounded<CameraEvent>());
  const sent = Effect.runSync(Ref.make<ReadonlyArray<Sent>>([]));

  const services = Layer.mergeAll(
    Layer.mock(Sources, {
      kinds: [],
      labels: Effect.succeed([{ camera, label: "Front Door" }]),
    }),
    Layer.mock(EventStore, { live: Stream.fromQueue(events) }),
    Layer.mock(Attention, { list: Effect.succeed([]) }),
    Layer.mock(Jobs, {}),
    Layer.mock(AlertPictures, {
      take: () => Effect.sleep(pictureTakes).pipe(Effect.as("picture")),
    }),
    Layer.mock(Push, {
      routes: Layer.empty,
      clients: Effect.succeed([{ client: "phone", device: null }]),
      send: (payload) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((at) =>
            Ref.update(sent, (all) => [...all, { at, payload }]),
          ),
        ),
    }),
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({ KESTREL_STATE: dataDir }),
    ),
  );

  const runtime = ManagedRuntime.make(
    Alerts.layer.pipe(
      Layer.provide(services),
      Layer.provideMerge(TestClock.layer()),
      Layer.provide(BunServices.layer),
    ),
  );

  const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

  await runtime.runPromise(Effect.andThen(Alerts, settle));

  return { runtime, events, sent, settle };
};

type App = Awaited<ReturnType<typeof open>>;

const alerts = host<App, Act, null, Snap>({
  open: (ctx) => open(ctx.dataDir),
  act: async (app, action) => {
    if (action.op === "wait") {
      await app.runtime.runPromise(
        TestClock.adjust(action.seconds * 1000).pipe(
          Effect.andThen(app.settle),
        ),
      );

      return null;
    }

    await app.runtime.runPromise(
      Queue.offer(app.events, {
        source: "reolink-front-door",
        camera,
        kind: action.kind,
        active: action.active,
        zone: action.zone,
        track: action.track,
        by: "kestrel",
        time: null,
        receivedAt: "2026-12-04T14:04:01.000Z",
      }).pipe(Effect.andThen(app.settle)),
    );

    return null;
  },
  observe: (app) =>
    app.runtime.runPromise(
      Effect.all({ now: Clock.currentTimeMillis, sent: Ref.get(app.sent) }),
    ),
  close: (app) => app.runtime.dispose(),
});

const events: Array<Choice<Act>> = (
  ["person", "vehicle", "motion"] as const
).flatMap((kind) =>
  (["Drive", "Door"] as const).flatMap((zone) =>
    ([1, 2] as const).flatMap((track) =>
      [true, false].map((active) =>
        choice<Act>({ op: "event", kind, zone, track, active }),
      ),
    ),
  ),
);

const waits = [1, 5, 60, 240, 300].map((seconds) =>
  choice<Act>({ op: "wait", seconds }, 3),
);

export default test<Act, undefined, { alerts: typeof alerts }>({
  id: "server-alerts",
  maxSteps: 16,
  hosts: { alerts },
  choices: () => [...events, ...waits],
  act: (w, action) => {
    w.hosts.alerts.send(action);
  },
  check: (w) => {
    const { now, sent } = w.snapshots.alerts;
    const last = new Map<string, Sent>();

    for (const each of sent) {
      const expires = Number(each.payload.data?.["expires"]);

      if (each.payload.ongoing !== undefined) {
        assert(
          expires > each.at,
          "live-not-expired",
          `${each.payload.tag} was sent live at ${each.at}, already expired at ${expires}`,
        );
      }

      last.set(each.payload.tag ?? "", each);
    }

    // Its quiet end follows once its time is up
    for (const [tag, each] of last) {
      if (each.payload.ongoing === undefined) continue;

      const expires = Number(each.payload.data?.["expires"]);

      assert(
        now <= expires,
        "live-ends",
        `${tag} is still live at ${now}, past its expiry at ${expires}`,
      );
    }
  },
});
