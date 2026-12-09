/**
 * What each device is alerted to, and sending it: a camera's motion, PIR or
 * what Kestrel's detector found as it starts, a parcel as it's left, and
 * what needs you, such as a
 * lost connection. Each device keeps its own rules, by the push client id its
 * browser or app keeps, in `alerts.json` in the state folder; a device with
 * none takes the default ones, and can limit a camera's people, vehicles or
 * animals to some of its zones. A camera alerts at most once a kind and zone
 * every five minutes, so a busy drive doesn't buzz a phone all afternoon.
 *
 * An alert goes to each client's push subscription and to the apps that
 * follow their device's alerts themselves, such as the desktop app, which
 * hear from it whether the device plays the alert's sound: by default only
 * for someone at the door and a parcel.
 *
 * A camera's alert carries its picture as it alerted. A person, vehicle,
 * animal or motion stays live while what set it off is still in view, as a
 * Live Update on Android, then a quiet alert takes its place saying how long
 * it lasted, or that it's still going after five minutes.
 *
 * @module
 */
import {
  cameraParts,
  UnknownCamera,
  type CameraEvent,
  type CameraId,
  type LocalTime,
} from "@timmo001/kestrel-core";
import type { PushPayload } from "@timmo001/groundwork-pwa/push";
import {
  Clock,
  Context,
  Duration,
  Effect,
  FiberMap,
  FileSystem,
  Layer,
  Option,
  Path,
  PubSub,
  Ref,
  Result,
  Schedule,
  Schema,
  Stream,
  Struct,
} from "effect";
import {
  type Alert,
  type AlertCamera,
  AlertKind,
  AlertRules,
  type AlertSettings,
  type DeviceAlerts,
  type TestAlert,
  defaultAlertKinds,
  defaultAlertSounds,
} from "./Api.ts";
import { AlertPictures, frameLink, pictureLink } from "./AlertPictures.ts";
import { Attention } from "./Attention.ts";
import { EventStore } from "./EventStore.ts";
import { stateFolder } from "./Folders.ts";
import { Push, type SendOptions } from "./Push.ts";
import { Sources } from "./Sources.ts";

/** How long a camera waits before alerting the same kind again. */
export const cooldown = Duration.minutes(5);

/** How often what needs you is looked at for new alerts. */
const checkEvery = Duration.seconds(15);

/** How far before an event its recording plays from, so the approach shows. */
const leadIn = 5_000;

/** The kinds that stay live on a phone while what set them off is still in view. */
const liveKinds: ReadonlySet<AlertKind> = new Set([
  "person",
  "vehicle",
  "animal",
  "motion",
]);

/** How long an alert stays live at most, should its end never arrive. */
export const liveFor = Duration.minutes(5);

/** How long a test alert stays live, so its end can be seen too. */
const testLiveFor = Duration.seconds(20);

/**
 * How an alert's push travels: at once to a sleeping phone, and given up on
 * if a phone that's off doesn't take it soon enough to still matter. A
 * problem with the server keeps for a day, a camera's alert ten minutes.
 */
const sendOptions = (alert: Alert): SendOptions => ({
  urgency: "high",
  ttl: alert.camera === null ? 86_400 : 600,
});

/** One device's rules, with the paired device that saved them. */
const Kept = Schema.Struct({
  ...AlertRules.fields,
  device: Schema.optionalKey(Schema.String),
});

interface Kept extends Schema.Schema.Type<typeof Kept> {}

const Stored = Schema.Struct({ rules: Schema.Array(Kept) });

interface Stored extends Schema.Schema.Type<typeof Stored> {}

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));

const isAlertKind = Schema.is(AlertKind);

/** The rules of a device that hasn't saved any. */
export const defaultRules = (client: string): AlertRules => ({
  client,
  attention: true,
  cameras: [],
});

/** Whether a device's rules play an alert's sound: those of its picked kinds, or the default ones. */
export const playsSound = (rules: AlertRules, alert: Alert) =>
  (rules.sounds ?? defaultAlertSounds).includes(alert.kind);

/** The kinds a device's rules alert it to on a camera. */
export const kindsFor = (
  rules: AlertRules,
  camera: CameraId,
): ReadonlyArray<AlertKind> =>
  rules.cameras.find((each) => each.camera === camera)?.kinds ??
  defaultAlertKinds;

/** Whether a device's rules want an alert: its camera's kind, from a zone it's limited to if it is. */
export const wants = (rules: AlertRules, alert: Alert) => {
  if (alert.kind === "attention") return rules.attention;

  const { camera, kind } = alert;

  if (camera === null || !kindsFor(rules, camera).includes(kind)) return false;

  const only = rules.cameras
    .find((each) => each.camera === camera)
    ?.zones?.find((each) => each.kind === kind)?.zones;

  return (
    only === undefined ||
    (alert.zone !== undefined && only.includes(alert.zone))
  );
};

/**
 * What a camera's alerts wait out the cooldown by: its kind and zone, so a
 * car on the road doesn't hold back one on the drive.
 */
export const cooldownKey = (
  camera: CameraId,
  kind: AlertKind,
  zone: string | undefined,
) => `${tagOf(camera, kind)}@${zone ?? ""}`;

/**
 * Whether a camera may alert again at `now`, given when each last did, by
 * `cooldownKey`.
 */
export const cooledDown = (
  sent: ReadonlyMap<string, number>,
  tag: string,
  now: number,
) => {
  const last = sent.get(tag);

  return last === undefined || now - last >= Duration.toMillis(cooldown);
};

/** The tag shared by a camera's alerts of one kind, so a newer one replaces the last. */
export const tagOf = (camera: CameraId, kind: AlertKind) => `${camera}:${kind}`;

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** This machine's wall-clock time at a moment. */
const localTime = (at: Date): LocalTime =>
  `${at.getFullYear()}-${twoDigits(at.getMonth() + 1)}-${twoDigits(at.getDate())}T${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}:${twoDigits(at.getSeconds())}`;

/** A wall-clock time moved back by some milliseconds, with no zone to shift it. */
const before = (time: LocalTime, millis: number): LocalTime =>
  new Date(Date.parse(`${time}Z`) - millis).toISOString().slice(0, 19);

const titles = {
  motion: "Motion",
  PIR: "PIR",
  person: "Person",
  vehicle: "Vehicle",
  animal: "Animal",
  parcel: "Parcel",
} as const satisfies { readonly [Kind in AlertKind]: string };

/**
 * The camera and kind of an event that alerts as it starts, or as it's seen
 * for a parcel, which neither starts nor ends; none for an end, or a kind
 * that doesn't alert.
 */
export const startOf = (
  event: CameraEvent,
): Option.Option<{ readonly camera: CameraId; readonly kind: AlertKind }> => {
  const { camera, kind, active } = event;

  const starts = active === true || (active === null && kind === "parcel");

  return camera === null || !starts || !isAlertKind(kind)
    ? Option.none()
    : Option.some({ camera, kind });
};

/**
 * The alert for an event as it starts, on a camera named `name`: it opens
 * the camera on Live, as it's happening now, with its recording from just
 * before the event a button away.
 */
export const alertOf = (
  event: CameraEvent,
  start: { readonly camera: CameraId; readonly kind: AlertKind },
  name: string,
  at: string,
): Alert => {
  const { camera, kind } = start;

  const time = before(
    event.time ?? localTime(new Date(event.receivedAt)),
    leadIn,
  );

  const recording = new URLSearchParams({
    camera,
    date: time.slice(0, 10),
    at: time,
  });

  const alert = {
    title: `${titles[kind]} at ${name}`,
    camera,
    kind,
    link: `./?${new URLSearchParams({ camera })}`,
    recording: `recordings?${recording}`,
    tag: tagOf(camera, kind),
    at,
  };

  return event.zone === undefined
    ? alert
    : { ...alert, zone: event.zone, body: `In ${event.zone}` };
};

/** How long something lasted, such as `45 s` or `2 min 5 s`. */
export const lasted = (millis: number) => {
  const seconds = Math.max(1, Math.round(millis / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;

  if (minutes === 0) return `${seconds} s`;

  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
};

/**
 * An alert as it stops being live, `millis` after it started: ended after
 * that long, or still going once it's been live as long as it can be.
 */
export const endOf = (
  alert: Alert,
  millis: number,
  stillGoing: boolean,
): Alert => {
  const how = `${stillGoing ? "still going" : "ended"} after ${lasted(millis)}`;

  return Struct.assign(alert, {
    body:
      alert.zone === undefined
        ? `${how.charAt(0).toUpperCase()}${how.slice(1)}`
        : `In ${alert.zone}, ${how}`,
  });
};

/**
 * How a push shows an alert: `live` from a time in Unix milliseconds, while
 * what set it off is still in view, or `quiet`, taking the place of the one
 * before without a sound.
 */
export interface Shown {
  readonly live?: number;
  readonly quiet?: boolean;
}

const tones = {
  motion: "warning",
  PIR: "important",
  person: "danger",
  vehicle: "info",
  animal: "success",
  parcel: "accent",
  attention: "warning",
} as const;

/**
 * What a push carries for an alert, which Groundwork's service worker shows
 * as it is: a camera's alert has Live and Recording buttons. `sound` says
 * whether the device it goes to plays the kind's sound, which the Android
 * app reads to pick the kind's notification channel, since it plays the
 * sound with the app closed.
 *
 * The camera's picture goes as the push's `image`, and where to fetch a
 * fresh frame from the camera as `data.frame`. A live alert is ongoing work,
 * which the Android app shows with a timer from when it started and a
 * picture it keeps fresh from `data.frame`, and a browser keeps until the
 * quiet alert that ends it takes its place.
 */
export const payloadOf = (
  alert: Alert,
  sound: boolean,
  shown: Shown = {},
): PushPayload => {
  const payload = {
    title: alert.title,
    tone: tones[alert.kind],
    level: shown.quiet === true ? ("passive" as const) : ("alert" as const),
    tag: alert.tag,
    link: alert.link,
    data: {
      kind: alert.kind,
      camera: alert.camera ?? "",
      frame: alert.camera === null ? "" : frameLink(alert.camera),
      sound: String(sound),
    },
  };

  const withBody =
    alert.body === undefined ? payload : { ...payload, body: alert.body };

  const withImage =
    alert.image === undefined ? withBody : { ...withBody, image: alert.image };

  const withActions =
    alert.recording === undefined
      ? withImage
      : {
          ...withImage,
          actions: [
            { title: "Live", link: alert.link },
            { title: "Recording", link: alert.recording },
          ],
        };

  return shown.live === undefined
    ? withActions
    : {
        ...withActions,
        ongoing: {
          id: alert.tag,
          status: alert.body ?? "Happening now",
          started: shown.live,
        },
      };
};

export class Alerts extends Context.Service<
  Alerts,
  {
    /** Every device's rules, and the clients with push that saved none. */
    readonly list: Effect.Effect<Array<DeviceAlerts>>;
    /** One device's rules, by its push client id, with the cameras they can cover. */
    readonly settings: (
      client: string,
      device: Option.Option<string>,
    ) => Effect.Effect<AlertSettings>;
    /** Saves one device's rules, as asked by a paired device. */
    readonly save: (
      rules: AlertRules,
      device: Option.Option<string>,
    ) => Effect.Effect<AlertSettings>;
    /** A device's alerts as they're sent, for an app that shows them itself. */
    readonly live: (device: Option.Option<string>) => Stream.Stream<Alert>;
    /** Drops a device's rules and push subscriptions, once it's unpaired. */
    readonly forget: (device: string) => Effect.Effect<void>;
    /**
     * Sends a test alert from one of the cameras to one device alone, by its
     * own sound picks, as the camera would send it now.
     */
    readonly test: (
      request: TestAlert,
      device: Option.Option<string>,
    ) => Effect.Effect<Alert, UnknownCamera>;
  }
>()("@timmo001/kestrel-server/Alerts") {
  static readonly layer = Layer.effect(
    Alerts,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sources = yield* Sources;
      const events = yield* EventStore;
      const attention = yield* Attention;
      const push = yield* Push;
      const pictures = yield* AlertPictures;
      const directory = yield* stateFolder;

      const file = path.join(directory, "alerts.json");

      const loaded = yield* fs.readFileString(file).pipe(
        Effect.map(decodeStored),
        Effect.orElseSucceed(() => Option.none<Stored>()),
      );

      const stored = yield* Ref.make<ReadonlyArray<Kept>>(
        Option.match(loaded, {
          onNone: () => [],
          onSome: ({ rules }) => rules,
        }),
      );

      const save = Effect.gen(function* () {
        yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

        yield* fs.writeFileString(
          file,
          JSON.stringify({ rules: yield* Ref.get(stored) }),
          { mode: 0o600 },
        );
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning(`Couldn't save the alert rules: ${error.message}`),
        ),
      );

      const rulesOf = (all: ReadonlyArray<Kept>, client: string): AlertRules =>
        all.find((each) => each.client === client) ?? defaultRules(client);

      const keyOf = (device: Option.Option<string>) => Option.getOrNull(device);

      // How many apps follow each device's alerts now, by its id
      const following = yield* Ref.make<ReadonlyMap<string | null, number>>(
        new Map(),
      );

      // The kinds each camera has reported, read from the kept days the first
      // time a device asks, then kept up to date as events arrive
      const seen = yield* Ref.make<
        Option.Option<ReadonlyMap<CameraId, ReadonlySet<AlertKind>>>
      >(Option.none());

      const addSeen = (
        map: ReadonlyMap<CameraId, ReadonlySet<AlertKind>>,
        event: CameraEvent,
      ) => {
        const { camera, kind } = event;

        if (camera === null || !isAlertKind(kind)) return map;

        const kinds = map.get(camera) ?? new Set();

        if (kinds.has(kind)) return map;

        return new Map(map).set(camera, new Set(kinds).add(kind));
      };

      const seenKinds = Effect.gen(function* () {
        const known = yield* Ref.get(seen);

        if (Option.isSome(known)) return known.value;

        let map: ReadonlyMap<CameraId, ReadonlySet<AlertKind>> = new Map();

        for (const date of yield* events.days) {
          for (const event of yield* events.day(date)) {
            map = addSeen(map, event);
          }
        }

        yield* Ref.set(seen, Option.some(map));

        return map;
      });

      /** Every camera that's on, with its label or name and the kinds it reports. */
      const cameras = Effect.gen(function* () {
        const settings = yield* sources.settings;
        const labels = yield* sources.labels;
        const reported = yield* seenKinds;

        const lists = yield* Effect.forEach(yield* sources.all, (source) =>
          source.cameras.pipe(Effect.orElseSucceed(() => [])),
        );

        return lists.flat().flatMap((camera): Array<AlertCamera> => {
          if (settings.off.includes(camera.id)) return [];

          const detection = settings.detection.find(
            (each) => each.camera === camera.id && each.enabled,
          );

          const kinds = new Set<AlertKind>([
            ...(reported.get(camera.id) ?? []),
            ...(detection?.labels ?? []),
          ]);

          if (camera.events) kinds.add("motion");

          return [
            {
              camera: camera.id,
              name:
                labels.find((each) => each.camera === camera.id)?.label ??
                camera.name,
              kinds: AlertKind.literals.filter((kind) => kinds.has(kind)),
              zones: detection?.zones.map((zone) => zone.name) ?? [],
            },
          ];
        });
      });

      /** A camera's label, else its name, else its id. */
      const nameOf = (camera: CameraId) =>
        Effect.gen(function* () {
          const label = (yield* sources.labels).find(
            (each) => each.camera === camera,
          );

          if (label !== undefined) return label.label;

          const source = yield* sources
            .find(cameraParts(camera).source)
            .pipe(Effect.option);

          if (Option.isNone(source)) return camera;

          const listed = yield* source.value.cameras.pipe(
            Effect.orElseSucceed(() => []),
          );

          return listed.find((each) => each.id === camera)?.name ?? camera;
        });

      const settingsOf = (client: string, device: Option.Option<string>) =>
        Effect.gen(function* () {
          const apps = (yield* Ref.get(following)).get(keyOf(device)) ?? 0;

          return {
            rules: rulesOf(yield* Ref.get(stored), client),
            cameras: yield* cameras,
            app: apps > 0,
          };
        });

      // Each alert as it's sent, with the one device it's for when it's a test
      const hub = yield* PubSub.unbounded<{
        readonly alert: Alert;
        readonly only: Option.Option<string | null>;
      }>();

      /**
       * Sends an alert to every client whose rules want it, saying to each
       * whether it plays the sound. A quiet one only takes the place of an
       * alert they already have, so the apps that follow alerts don't hear
       * of it again.
       */
      const deliver = Effect.fn("Alerts.deliver")(function* (
        alert: Alert,
        shown: Shown = {},
      ) {
        const all = yield* Ref.get(stored);

        const clients = (yield* push.clients)
          .map(({ client }) => rulesOf(all, client))
          .filter((rules) => wants(rules, alert));

        for (const sound of [true, false]) {
          const group = clients
            .filter((rules) => playsSound(rules, alert) === sound)
            .map((rules) => rules.client);

          if (group.length > 0) {
            yield* push.send(
              payloadOf(alert, sound, shown),
              group,
              sendOptions(alert),
            );
          }
        }

        if (shown.quiet !== true) {
          yield* PubSub.publish(hub, { alert, only: Option.none() });
        }
      });

      /** A camera's alert with its picture, which is taken as it's sent. */
      const withPicture = (alert: Alert) =>
        alert.camera === null
          ? Effect.succeed(alert)
          : pictures
              .take(alert.camera)
              .pipe(
                Effect.map((id) =>
                  Struct.assign(alert, { image: pictureLink(id) }),
                ),
              );

      // When each camera, kind and zone last alerted, by its cooldown key
      const sent = yield* Ref.make<ReadonlyMap<string, number>>(new Map());

      // The alerts still live, by tag: when each started, and how many of
      // what set it off are still in view, so it ends once each has gone
      const lives = yield* Ref.make<
        ReadonlyMap<
          string,
          {
            readonly alert: Alert;
            readonly started: number;
            readonly count: number;
          }
        >
      >(new Map());

      // Each live alert's timeout, by tag, and each test alert's end
      const timeouts = yield* FiberMap.make<string>();

      /** Ends a live alert with a quiet one in its place, saying how long it lasted. */
      const end = (tag: string, stillGoing: boolean) =>
        Effect.gen(function* () {
          const live = yield* Ref.modify(lives, (map) => {
            const was = map.get(tag);

            if (was === undefined) return [undefined, map];

            const next = new Map(map);

            next.delete(tag);

            return [was, next];
          });

          if (live === undefined) return;

          const now = yield* Clock.currentTimeMillis;

          yield* deliver(endOf(live.alert, now - live.started, stillGoing), {
            quiet: true,
          });
        });

      /** One of what set off a live alert has gone; the last to go ends it. */
      const gone = Effect.fn("Alerts.gone")(function* (event: CameraEvent) {
        const { camera, kind } = event;

        if (camera === null || !isAlertKind(kind)) return;

        const tag = tagOf(camera, kind);

        const last = yield* Ref.modify(lives, (map) => {
          const was = map.get(tag);

          if (was === undefined) return [false, map];

          if (was.count > 1) {
            return [
              false,
              new Map(map).set(tag, { ...was, count: was.count - 1 }),
            ];
          }

          return [true, map];
        });

        if (!last) return;

        yield* FiberMap.remove(timeouts, tag);
        yield* end(tag, false);
      });

      const onEvent = Effect.fn("Alerts.onEvent")(function* (
        event: CameraEvent,
      ) {
        yield* Ref.update(
          seen,
          Option.map((map) => addSeen(map, event)),
        );

        if (event.active === false) return yield* gone(event);

        const now = yield* Clock.currentTimeMillis;
        const start = startOf(event);

        if (Option.isNone(start)) return;

        const { camera, kind } = start.value;
        const tag = tagOf(camera, kind);
        const key = cooldownKey(camera, kind, event.zone);

        // Another in view while an alert is live keeps it live until it goes too
        const live = yield* Ref.modify(lives, (map) => {
          const was = map.get(tag);

          return was === undefined
            ? [undefined, map]
            : [was, new Map(map).set(tag, { ...was, count: was.count + 1 })];
        });

        const due = yield* Ref.modify(sent, (map) =>
          cooledDown(map, key, now)
            ? [true, new Map(map).set(key, now)]
            : [false, map],
        );

        if (!due) return;

        const alert = yield* withPicture(
          alertOf(
            event,
            start.value,
            yield* nameOf(camera),
            new Date(now).toISOString(),
          ),
        );

        if (!liveKinds.has(kind)) return yield* deliver(alert);

        // A newer alert of a live one, from another zone, keeps its start
        const started = live?.started ?? now;

        yield* Ref.update(lives, (map) =>
          new Map(map).set(tag, {
            alert,
            started,
            count: map.get(tag)?.count ?? 1,
          }),
        );

        if (live === undefined) {
          yield* FiberMap.run(
            timeouts,
            tag,
            Effect.sleep(liveFor).pipe(Effect.andThen(end(tag, true))),
          );
        }

        yield* deliver(alert, { live: started });
      });

      yield* events.live.pipe(Stream.runForEach(onEvent), Effect.forkScoped);

      // What needs you, each alert sent once as it starts
      const lastAttention = yield* Ref.make<ReadonlySet<string>>(new Set());

      const checkAttention = Effect.gen(function* () {
        const items = (yield* attention.list).filter(
          (item) => item.level === "alert",
        );

        const known = yield* Ref.getAndSet(
          lastAttention,
          new Set(items.map((item) => item.message)),
        );

        const at = new Date(yield* Clock.currentTimeMillis).toISOString();

        yield* Effect.forEach(
          items.filter((item) => !known.has(item.message)),
          (item) =>
            deliver({
              title: "Kestrel",
              body: item.message,
              camera: null,
              kind: "attention",
              link: "./",
              tag: item.kind,
              at,
            }),
          { discard: true },
        );
      });

      yield* checkAttention.pipe(
        Effect.repeat(Schedule.spaced(checkEvery)),
        Effect.forkScoped,
      );

      const list = Effect.gen(function* () {
        const all = yield* Ref.get(stored);
        const clients = yield* push.clients;

        const pushed = new Set(clients.map(({ client }) => client));

        const saved = all.map((each): DeviceAlerts =>
          Struct.assign(each, {
            device: each.device ?? null,
            push: pushed.has(each.client),
          }),
        );

        const unsaved = clients
          .filter(({ client }) => !all.some((each) => each.client === client))
          .map(({ client, device }): DeviceAlerts => {
            const rules = defaultRules(client);

            return {
              client,
              attention: rules.attention,
              cameras: rules.cameras,
              device,
              push: true,
            };
          });

        return [...saved, ...unsaved];
      });

      const saveRules = Effect.fn("Alerts.save")(function* (
        rules: AlertRules,
        device: Option.Option<string>,
      ) {
        const kept: Kept = Option.match(device, {
          onNone: () => rules,
          onSome: (id) => Struct.assign(rules, { device: id }),
        });

        yield* Ref.update(stored, (all) => [
          ...all.filter((each) => each.client !== rules.client),
          kept,
        ]);

        yield* save;

        return yield* settingsOf(rules.client, device);
      });

      /** The rules of every client a device saved, or the default ones for a device that saved none. */
      const rulesOfDevice = (device: string | null) =>
        Ref.get(stored).pipe(
          Effect.map((all) => {
            const own = all.filter((each) => (each.device ?? null) === device);

            return own.length > 0 ? own : [defaultRules("")];
          }),
        );

      const live = (device: Option.Option<string>) => {
        const key = keyOf(device);

        const count = (by: number) =>
          Ref.update(following, (map) => {
            const next = new Map(map);
            const left = (map.get(key) ?? 0) + by;

            if (left > 0) next.set(key, left);
            else next.delete(key);

            return next;
          });

        return Stream.unwrap(
          Effect.acquireRelease(count(1), () => count(-1)).pipe(
            Effect.as(
              Stream.fromPubSub(hub).pipe(
                Stream.filter(({ only }) =>
                  Option.match(only, {
                    onNone: () => true,
                    onSome: (device) => device === key,
                  }),
                ),
                Stream.filterMapEffect(({ alert, only }) =>
                  rulesOfDevice(key).pipe(
                    Effect.map((all) => {
                      // A test arrives whatever the rules want, with their sound
                      const wanting = Option.isSome(only)
                        ? all
                        : all.filter((rules) => wants(rules, alert));

                      return wanting.length === 0
                        ? Result.failVoid
                        : Result.succeed(
                            Struct.assign(alert, {
                              sound: wanting.some((rules) =>
                                playsSound(rules, alert),
                              ),
                            }),
                          );
                    }),
                  ),
                ),
              ),
            ),
          ),
        );
      };

      const forget = Effect.fn("Alerts.forget")(function* (device: string) {
        const dropped = yield* Ref.modify(stored, (all) => {
          const kept = all.filter((each) => each.device !== device);

          return [kept.length < all.length, kept];
        });

        if (dropped) yield* save;

        yield* push.forget(device);
      });

      const test = Effect.fn("Alerts.test")(function* (
        request: TestAlert,
        device: Option.Option<string>,
      ) {
        const { client, camera, kind } = request;

        const known = (yield* cameras).some((each) => each.camera === camera);

        if (!known) {
          return yield* new UnknownCamera({
            message: `There's no camera ${camera} that's on`,
          });
        }

        const now = yield* Clock.currentTimeMillis;

        const event: CameraEvent = {
          source: cameraParts(camera).source,
          camera,
          kind,
          active: true,
          time: localTime(new Date(now)),
          receivedAt: new Date(now).toISOString(),
        };

        const real = yield* withPicture(
          alertOf(
            event,
            { camera, kind },
            yield* nameOf(camera),
            new Date(now).toISOString(),
          ),
        );

        // Its own tag, so it doesn't replace a real alert from the camera
        const alert: Alert = Struct.assign(real, {
          body: "A test alert from Settings",
          tag: `${real.tag}:test`,
        });

        const rules = rulesOf(yield* Ref.get(stored), client);
        const sound = playsSound(rules, alert);
        const live = liveKinds.has(kind);

        yield* push.send(
          payloadOf(alert, sound, live ? { live: now } : {}),
          [client],
          sendOptions(alert),
        );

        // A live kind ends shortly, as a real one would once it's gone
        if (live) {
          yield* FiberMap.run(
            timeouts,
            alert.tag,
            Effect.sleep(testLiveFor).pipe(
              Effect.andThen(
                push.send(
                  payloadOf(
                    endOf(alert, Duration.toMillis(testLiveFor), false),
                    sound,
                    { quiet: true },
                  ),
                  [client],
                  sendOptions(alert),
                ),
              ),
            ),
          );
        }

        yield* PubSub.publish(hub, {
          alert,
          only: Option.some(keyOf(device)),
        });

        return alert;
      });

      return Alerts.of({
        list,
        settings: settingsOf,
        save: saveRules,
        live,
        forget,
        test,
      });
    }),
  );
}
