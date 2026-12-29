/**
 * Checks the ways alerts could go wrong without anyone noticing: a flood
 * from a busy camera, a device getting alerts it turned off, or none of
 * those it should get by default, sounds playing for the wrong kinds, a
 * live alert that never ends on the phone or lingers past its time, and a
 * car's alert fighting a person's for the top.
 */
import { BunServices } from "@effect/platform-bun";
import {
  type CameraEvent,
  type DetectionLabel,
  Settings,
} from "@timmo001/kestrel-core";
import type { PushPayload } from "@timmo001/groundwork-pwa/push";
import { expect, test } from "bun:test";
import {
  ConfigProvider,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Queue,
  Ref,
  Schema,
  Stream,
  Struct,
} from "effect";
import { TestClock } from "effect/testing";
import { AlertPictures } from "./AlertPictures.ts";
import {
  Alerts,
  alertOf,
  cooledDown,
  cooldown,
  cooldownKey,
  defaultRules,
  endOf,
  expiresAfterEnd,
  expiresBy,
  keepFor,
  outranked,
  payloadOf,
  playsSound,
  sendOptions,
  startOf,
  wants,
} from "./Alerts.ts";
import { Attention } from "./Attention.ts";
import type { JobState } from "./Api.ts";
import { EventStore } from "./EventStore.ts";
import { Jobs } from "./Jobs.ts";
import { Push } from "./Push.ts";
import { Sources } from "./Sources.ts";

const event = (overrides: Partial<CameraEvent> = {}): CameraEvent => ({
  source: "reolink-front-door",
  camera: "reolink-front-door/1",
  kind: "person",
  active: true,
  time: "2026-12-04T14:04:01",
  receivedAt: "2026-12-04T14:04:01.000Z",
  ...overrides,
});

const alertFor = (overrides: Partial<CameraEvent> = {}) => {
  const found = event(overrides);
  const start = startOf(found);

  if (Option.isNone(start)) throw new Error("It doesn't alert");

  return alertOf(found, start.value, "Front Door", "2026-12-04T14:04:02Z");
};

test("only a start of a camera's motion, PIR or detection alerts, or a parcel or doorbell press", () => {
  expect(Option.isSome(startOf(event()))).toBe(true);
  expect(Option.isNone(startOf(event({ active: false })))).toBe(true);
  expect(Option.isNone(startOf(event({ active: null })))).toBe(true);
  expect(Option.isSome(startOf(event({ kind: "parcel", active: null })))).toBe(
    true,
  );
  expect(
    Option.isSome(startOf(event({ kind: "doorbell", active: null }))),
  ).toBe(true);
  expect(Option.isNone(startOf(event({ camera: null })))).toBe(true);
  expect(Option.isNone(startOf(event({ kind: "video loss" })))).toBe(true);
});

test("an alert names the camera, opens it on Live and has its recording from just before it", () => {
  const alert = alertFor({ zone: "Drive" });

  expect(alert.title).toBe("Person at Front Door");
  expect(alert.body).toBe("In Drive");
  expect(alert.zone).toBe("Drive");
  expect(alert.tag).toBe("reolink-front-door/1:person");

  const live = new URL(alert.link, "http://kestrel/");

  expect(live.pathname).toBe("/");
  expect(live.searchParams.get("camera")).toBe("reolink-front-door/1");

  const recording = new URL(alert.recording ?? "", "http://kestrel/");

  expect(recording.pathname).toBe("/recordings");
  expect(recording.searchParams.get("camera")).toBe("reolink-front-door/1");
  expect(recording.searchParams.get("date")).toBe("2026-12-04");
  expect(recording.searchParams.get("at")).toBe("2026-12-04T14:03:56");

  // Live first, then the recording, as the notification's buttons
  expect(payloadOf(alert, true).actions).toEqual([
    { title: "Live", link: alert.link },
    { title: "Recording", link: alert.recording ?? "" },
  ]);
});

test("a push says its kind and whether the device plays its sound, for the Android app's channels", () => {
  const alert = alertFor();

  expect(payloadOf(alert, true).data).toEqual({
    kind: "person",
    camera: "reolink-front-door/1",
    frame: "api/cameras/reolink-front-door/1/frame",
    sound: "true",
  });
  expect(payloadOf(alert, false).data?.["sound"]).toBe("false");
});

test("a live alert is ongoing from its start, then a quiet one in its place says how long it lasted", () => {
  const alert = Struct.assign(alertFor({ zone: "Drive" }), {
    image: "api/alerts/pictures/abc",
  });

  const live = payloadOf(alert, true, { live: 1_000 });

  expect(live.image).toBe("api/alerts/pictures/abc");
  expect(live.level).toBe("alert");
  expect(live.ongoing).toEqual({
    id: alert.tag,
    status: "In Drive",
    started: 1_000,
  });

  const ended = payloadOf(endOf(alert, 83_000, false), true, { quiet: true });

  // The same tag, so it takes the live one's place, without a sound
  expect(ended.tag).toBe(live.tag);
  expect(ended.level).toBe("passive");
  expect(ended.ongoing).toBeUndefined();
  expect(ended.image).toBe(alert.image);
  expect(ended.body).toBe("In Drive, ended after 1 min 23 s");

  expect(endOf(alertFor(), Duration.toMillis(keepFor.person), true).body).toBe(
    "Still going after 10 min",
  );
});

test("a person outranks a vehicle, which outranks an animal, which outranks motion and PIR", () => {
  expect(outranked("vehicle", ["person"])).toBe(true);
  expect(outranked("animal", ["vehicle"])).toBe(true);
  expect(outranked("motion", ["animal"])).toBe(true);
  expect(outranked("PIR", ["animal"])).toBe(true);
  expect(outranked("person", ["vehicle", "animal"])).toBe(false);
  expect(outranked("vehicle", ["vehicle"])).toBe(false);
  expect(outranked("PIR", ["motion"])).toBe(false);

  // A parcel and a doorbell press are news of their own
  expect(outranked("parcel", ["person"])).toBe(false);
  expect(outranked("doorbell", ["person"])).toBe(false);
  expect(outranked("motion", ["parcel"])).toBe(false);
});

test("an ended alert goes 5 minutes after, but never past its kind's longest", () => {
  const started = 1_000_000;

  expect(expiresAfterEnd("person", started, started + 60_000)).toBe(
    started + 6 * 60_000,
  );
  expect(expiresAfterEnd("vehicle", started, started + 4 * 60_000)).toBe(
    started + 5 * 60_000,
  );
  expect(expiresBy("parcel", started)).toBe(started + 12 * 3_600_000);
});

test("a push is given up on once its alert expires, and a camera's after ten minutes at most", () => {
  const now = 1_000_000;
  const alert = alertFor();

  expect(sendOptions(alert, now + 90_000, now).ttl).toBe(90);
  expect(sendOptions(alert, now - 1, now).ttl).toBe(0);
  expect(sendOptions(alert, expiresBy("parcel", now), now).ttl).toBe(600);
  expect(payloadOf(alert, true, { expires: now }).data?.["expires"]).toBe(
    String(now),
  );
});

test("only someone at the door, a parcel and the doorbell play a sound until a device picks its own", () => {
  const rules = defaultRules("phone");

  expect(playsSound(rules, alertFor())).toBe(true);
  expect(playsSound(rules, alertFor({ kind: "parcel", active: null }))).toBe(
    true,
  );
  expect(playsSound(rules, alertFor({ kind: "doorbell", active: null }))).toBe(
    true,
  );
  expect(playsSound(rules, alertFor({ kind: "vehicle" }))).toBe(false);

  const picked = Struct.assign(rules, { sounds: ["vehicle" as const] });

  expect(playsSound(picked, alertFor({ kind: "vehicle" }))).toBe(true);
  expect(playsSound(picked, alertFor())).toBe(false);
});

test("a camera alerts a kind once every five minutes in each zone", () => {
  const key = cooldownKey("swann/1", "motion", undefined);
  const now = 1_000_000;
  const sent = new Map([[key, now]]);
  const wait = Duration.toMillis(cooldown);

  expect(cooledDown(new Map(), key, now)).toBe(true);
  expect(cooledDown(sent, key, now + wait - 1)).toBe(false);
  expect(cooledDown(sent, key, now + wait)).toBe(true);
  expect(cooledDown(sent, cooldownKey("swann/1", "PIR", undefined), now)).toBe(
    true,
  );
  expect(
    cooledDown(sent, cooldownKey("swann/2", "motion", undefined), now),
  ).toBe(true);

  // A car on the road doesn't hold back one on the drive
  expect(cooledDown(sent, cooldownKey("swann/1", "motion", "Drive"), now)).toBe(
    true,
  );
});

test("a kind limited to zones only alerts from them", () => {
  const rules = {
    client: "phone",
    attention: true,
    cameras: [
      {
        camera: "reolink-front-door/1",
        kinds: ["person" as const, "vehicle" as const],
        zones: [{ kind: "vehicle" as const, zones: ["Drive"] }],
      },
    ],
  };

  expect(wants(rules, alertFor({ kind: "vehicle", zone: "Drive" }))).toBe(true);
  expect(wants(rules, alertFor({ kind: "vehicle", zone: "Path" }))).toBe(false);
  expect(wants(rules, alertFor({ kind: "vehicle" }))).toBe(false);

  // Other kinds still alert from anywhere
  expect(wants(rules, alertFor({ kind: "person" }))).toBe(true);
});

test("a device that saved no rules gets all but plain motion", () => {
  const rules = defaultRules("phone");

  expect(wants(rules, alertFor())).toBe(true);
  expect(wants(rules, alertFor({ kind: "PIR" }))).toBe(true);
  expect(wants(rules, alertFor({ kind: "motion" }))).toBe(false);
});

test("a device's own kinds for a camera replace the default ones", () => {
  const rules = {
    client: "phone",
    attention: false,
    cameras: [{ camera: "reolink-front-door/1", kinds: ["motion" as const] }],
  };

  expect(wants(rules, alertFor({ kind: "motion" }))).toBe(true);
  expect(wants(rules, alertFor())).toBe(false);

  // A camera it lists nothing for still takes the default ones
  expect(
    wants(
      rules,
      alertFor({ source: "swann", camera: "swann/1", kind: "person" }),
    ),
  ).toBe(true);

  const attention = {
    title: "Kestrel",
    camera: null,
    kind: "attention" as const,
    link: "./",
    tag: "disk",
    at: "2026-12-04T14:04:02Z",
  };

  expect(wants(rules, attention)).toBe(false);
  expect(wants(defaultRules("phone"), attention)).toBe(true);
});

/** What a test camera reports, and the pushes its alerts sent, in order. */
interface Camera {
  readonly report: (overrides: Partial<CameraEvent>) => Effect.Effect<void>;
  readonly pushes: Effect.Effect<ReadonlyArray<PushPayload>>;
}

/**
 * Runs `program` with `Alerts` over a new, empty state folder, the Front
 * Door camera's events from `report`, and one phone with the default
 * rules, whose pushes it keeps. Kestrel's own detection looks for `labels`
 * on it, and its detector is in the state `detector`.
 */
const run = <A>(
  program: (camera: Camera) => Effect.Effect<A>,
  labels: ReadonlyArray<DetectionLabel> = [],
  detector: JobState = "running",
) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<CameraEvent>();
    const pushes = yield* Ref.make<ReadonlyArray<PushPayload>>([]);

    const state = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(
      { prefix: "kestrel-alerts-" },
    );

    const services = Layer.mergeAll(
      Layer.mock(Sources, {
        kinds: [],
        labels: Effect.succeed([
          { camera: "reolink-front-door/1", label: "Front Door" },
        ]),
        settings: Schema.decodeUnknownEffect(Settings)({
          sources: [],
          cameras: [],
          detection: [{ camera: "reolink-front-door/1", labels }],
        }).pipe(Effect.orDie),
      }),
      Layer.mock(EventStore, { live: Stream.fromQueue(events) }),
      Layer.mock(Attention, { list: Effect.succeed([]) }),
      Layer.mock(Jobs, {
        list: Effect.succeed([
          {
            id: "detect",
            kind: "detect" as const,
            name: "Detect",
            state: detector,
            detail: "",
            since: "",
          },
        ]),
      }),
      Layer.mock(AlertPictures, { take: () => Effect.succeed("picture") }),
      Layer.mock(Push, {
        routes: Layer.empty,
        clients: Effect.succeed([{ client: "phone", device: null }]),
        send: (payload) => Ref.update(pushes, (sent) => [...sent, payload]),
      }),
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ KESTREL_STATE: state }),
      ),
    );

    // Long enough for each event to be taken and its pushes sent
    const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

    const camera: Camera = {
      report: (overrides) =>
        Effect.gen(function* () {
          yield* Queue.offer(
            events,
            event({ zone: "Drive", track: 1, ...overrides }),
          );
          yield* settle;
        }),
      pushes: Ref.get(pushes),
    };

    return yield* Effect.gen(function* () {
      yield* Alerts;
      yield* settle;

      return yield* program(camera);
    }).pipe(Effect.provide(Alerts.layer.pipe(Layer.provide(services))));
  }).pipe(
    Effect.scoped,
    Effect.provide(TestClock.layer()),
    Effect.provide(BunServices.layer),
    Effect.runPromise,
  );

test("a delivery that both the camera and Kestrel's detector see alerts once, as Kestrel's", async () => {
  const deliver = (camera: Camera) =>
    Effect.gen(function* () {
      const parcel = { kind: "parcel", active: null } as const;

      yield* camera.report({ ...parcel, zone: "Camera's" });

      const own = (yield* camera.pushes).length;

      yield* camera.report({ ...parcel, by: "kestrel" });

      return { own, all: yield* camera.pushes };
    });

  const looking = await run(deliver, ["person", "parcel"]);

  expect(looking.own).toBe(0);
  expect(looking.all.map((each) => each.body)).toEqual(["In Drive"]);

  // Where Kestrel only looks for people, the camera's own parcel is the news
  expect((await run(deliver, ["person"])).own).toBe(1);

  // And where its detector has stopped, or isn't ready, and would miss it
  expect((await run(deliver, ["person", "parcel"], "failed")).own).toBe(1);
  expect((await run(deliver, ["person", "parcel"], "waiting")).own).toBe(1);
});

test("a doorbell that flickers alerts once, and the next visitor rings 30 seconds on", async () => {
  const pushes = await run((camera) =>
    Effect.gen(function* () {
      const press = camera.report({ kind: "doorbell", active: null });

      yield* press;
      yield* TestClock.adjust("17 seconds");
      yield* press;

      const flickered = (yield* camera.pushes).length;

      yield* TestClock.adjust("13 seconds");
      yield* press;

      return { flickered, all: yield* camera.pushes };
    }),
  );

  expect(pushes.flickered).toBe(1);
  expect(pushes.all.map((each) => each.level)).toEqual(["alert", "alert"]);
});

test("someone walking from the door to the drive ends as they leave both, not when they leave one", async () => {
  const pushes = await run((camera) =>
    Effect.gen(function* () {
      yield* camera.report({ zone: "Door" });
      yield* camera.report({ zone: "Drive" });
      yield* camera.report({ zone: "Drive", active: false });

      const whileAtTheDoor = yield* camera.pushes;

      yield* TestClock.adjust("30 seconds");
      yield* camera.report({ zone: "Door", active: false });

      return { whileAtTheDoor, all: yield* camera.pushes };
    }),
  );

  // The door alerts, then the drive in its place, both live
  expect(pushes.whileAtTheDoor.map((each) => each.level)).toEqual([
    "alert",
    "alert",
  ]);

  const ended = pushes.all.at(-1);

  expect(pushes.all).toHaveLength(3);
  expect(ended?.level).toBe("passive");
  expect(ended?.ongoing).toBeUndefined();
  expect(ended?.body).toBe("In Drive, ended after 30 s");
  expect(ended?.data?.["expires"]).toBe(String(30_000 + 5 * 60_000));
});

test("an end that pairs with no start leaves the alert live", async () => {
  const pushes = await run((camera) =>
    Effect.gen(function* () {
      yield* camera.report({});
      yield* camera.report({ track: 2, active: false });

      return yield* camera.pushes;
    }),
  );

  expect(pushes).toHaveLength(1);
  expect(pushes[0]?.ongoing).toBeDefined();
});

test("a live alert whose end never comes goes at its kind's longest", async () => {
  const pushes = await run((camera) =>
    Effect.gen(function* () {
      yield* camera.report({ kind: "vehicle" });
      yield* TestClock.adjust(keepFor.vehicle);
      yield* Effect.repeat(Effect.yieldNow, { times: 100 });

      return yield* camera.pushes;
    }),
  );

  expect(pushes[0]?.data?.["expires"]).toBe(String(5 * 60_000));

  // Already expired, so the Android app takes it away as it arrives
  expect(pushes.at(-1)?.level).toBe("passive");
  expect(pushes.at(-1)?.body).toBe("In Drive, still going after 5 min");
  expect(pushes.at(-1)?.data?.["expires"]).toBe(String(5 * 60_000));
});

test("a person takes over from a car on the drive, and a car beneath them arrives quiet", async () => {
  const pushes = await run((camera) =>
    Effect.gen(function* () {
      yield* camera.report({ kind: "vehicle" });
      yield* camera.report({ kind: "person", track: 2 });
      yield* camera.report({ kind: "animal", track: 3 });

      return yield* camera.pushes;
    }),
  );

  expect(
    pushes.map((each) => [
      each.data?.["kind"],
      each.level,
      each.ongoing !== undefined,
    ]),
  ).toEqual([
    ["vehicle", "alert", true],
    // The car goes quiet before the person arrives
    ["vehicle", "passive", false],
    ["person", "alert", true],
    ["animal", "passive", false],
  ]);
});
