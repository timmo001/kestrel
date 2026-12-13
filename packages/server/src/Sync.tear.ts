/**
 * A tear model of copying recordings from a source: recordings of two kinds
 * turn up on a source at different ages, time passes on a test clock, and
 * the copy job looks every ten minutes. A recording is copied at most once,
 * never from past the hours its kind is kept, and every one that's settled
 * and within its hours is in the folder once a few passes have run.
 *
 * @module
 */
import { BunServices } from "@effect/platform-bun";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import type { Recording, Source } from "@timmo001/kestrel-core";
import { Settings } from "@timmo001/kestrel-core";
import * as Nvr from "@timmo001/kestrel-nvr";
import {
  Clock,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  ManagedRuntime,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { Jobs } from "./Jobs.ts";
import { Sources } from "./Sources.ts";
import { layer as syncLayer } from "./Sync.ts";
import { Usage } from "./Usage.ts";

const start = Date.UTC(2026, 11, 13, 12);

const minute = 60_000;

const hour = 60 * minute;

const continuousHours = 1;

const clipHours = 2;

type Act =
  | { op: "add"; continuous: boolean; age: 7 | 30 | 90 | 150 }
  | { op: "wait"; seconds: 60 | 600 | 1800 };

interface Added {
  readonly recording: Recording;
  readonly continuous: boolean;
  readonly addedAt: number;
}

interface Call {
  readonly begin: string;
  readonly at: number;
  readonly continuous: boolean;
}

interface Snap {
  readonly now: number;
  readonly added: ReadonlyArray<Added>;
  readonly calls: ReadonlyArray<Call>;
  readonly present: ReadonlyArray<string>;
}

const camera = "fake/1";

const settings = Schema.decodeUnknownSync(Settings)({
  sources: [],
  cameras: [],
  recording: { continuousHours, clipHours, diskShare: 90 },
});

const open = async (dataDir: string) => {
  const added: Array<Added> = [];
  const calls: Array<Call> = [];

  const source: Source = {
    id: "fake",
    kind: "fake",
    name: "Fake",
    connection: Effect.succeed({ connected: true, since: null, error: null }),
    attention: Effect.succeed([]),
    live: Effect.succeed([]),
    cameras: Effect.succeed([
      {
        id: camera,
        name: "One",
        channel: 1,
        signal: null,
        live: true,
        still: false,
        recordings: true,
        events: false,
      },
    ]),
    recordings: {
      days: (month) =>
        Effect.succeed(
          [
            ...new Set(added.map((each) => each.recording.begin.slice(0, 10))),
          ].flatMap((date) =>
            date.startsWith(month) ? [{ date, reasons: [] }] : [],
          ),
        ),
      list: (_camera, date) =>
        Effect.succeed(
          added.flatMap((each) =>
            each.recording.begin.startsWith(date) ? [each.recording] : [],
          ),
        ),
      video: (options) =>
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis;

          const found = added.find(
            (each) => each.recording.begin === options.begin,
          );

          calls.push({
            begin: options.begin,
            at,
            continuous: found?.continuous ?? false,
          });

          yield* Effect.sleep(20_000);

          return Stream.empty;
        }),
    },
  };

  const services = Layer.mergeAll(
    Layer.mock(Sources, {
      all: Effect.succeed([source]),
      kinds: [],
      settings: Effect.succeed(settings),
    }),
    Layer.mock(Jobs, { update: () => Effect.void }),
    Layer.mock(Usage, { whenRoom: () => Effect.succeed(false) }),
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({ KESTREL_STATE: dataDir }),
    ),
  );

  const runtime = ManagedRuntime.make(
    syncLayer.pipe(
      Layer.provide(services),
      Layer.provideMerge(TestClock.layer()),
      Layer.provideMerge(BunServices.layer),
    ),
  );

  const settle = Effect.repeat(Effect.yieldNow, { times: 300 });

  await runtime.runPromise(
    TestClock.setTime(start).pipe(Effect.andThen(settle)),
  );

  return { runtime, settle, added, calls, folder: `${dataDir}/recordings` };
};

type App = Awaited<ReturnType<typeof open>>;

let opened = 0;

const sync = host<App, Act, null, Snap>({
  open: (ctx) => open(`${ctx.dataDir}/open-${(opened += 1)}`),
  act: async (app, action) => {
    if (action.op === "wait") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          // In small steps, as time really passes, so the passes run in order
          for (let each = 0; each < action.seconds; each += 30) {
            yield* TestClock.adjust(30_000);
            yield* app.settle;
            yield* Effect.promise(
              () => new Promise((done) => setTimeout(done, 15)),
            );
            yield* app.settle;
          }
        }),
      );

      return null;
    }

    await app.runtime.runPromise(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const begin = now - action.age * minute - app.added.length * 1000;

        app.added.push({
          continuous: action.continuous,
          addedAt: now,
          recording: {
            camera,
            begin: Nvr.localTime(begin),
            end: Nvr.localTime(begin + minute),
            reasons: [action.continuous ? "normal" : "motion"],
            bytes: 1000,
          },
        });
      }),
    );

    return null;
  },
  observe: (app) =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const now = yield* Clock.currentTimeMillis;

        const names = yield* fs
          .readDirectory(app.folder, { recursive: true })
          .pipe(Effect.orElseSucceed((): Array<string> => []));

        const present = names.flatMap((name) => {
          const parts = name.split("/");
          const date = parts.at(-2);
          const file = parts.at(-1);

          return date !== undefined && file?.endsWith(".mp4")
            ? [`${date}T${file.slice(0, 8).replaceAll("-", ":")}`]
            : [];
        });

        return {
          now,
          added: [...app.added],
          calls: [...app.calls],
          present,
        };
      }),
    ),
  close: (app) => app.runtime.dispose(),
});

const ages = [7, 30, 90, 150] as const;

const adds = [true, false].flatMap((continuous) =>
  ages.map((age) => choice<Act>({ op: "add", continuous, age }, 2)),
);

const waits = ([60, 600, 1800] as const).map((seconds) =>
  choice<Act>({ op: "wait", seconds }, 2),
);

export default test<Act, undefined, { sync: typeof sync }>({
  id: "server-sync",
  maxSteps: 10,
  hosts: { sync },
  choices: (): Choice<Act>[] => [...adds, ...waits],
  act: (w, action) => {
    w.hosts.sync.send(action);
  },
  check: (w) => {
    const { now, added, calls, present } = w.snapshots.sync;
    const seen = new Set<string>();

    for (const call of calls) {
      assert(
        !seen.has(call.begin),
        "copied-once",
        `${call.begin} was copied more than once`,
      );

      seen.add(call.begin);

      const hours = call.continuous ? continuousHours : clipHours;

      assert(
        call.begin >= Nvr.localTime(call.at - hours * hour),
        "within-hours",
        `${call.begin} was copied at ${call.at}, past its ${hours} hours`,
      );
    }

    for (const each of added) {
      const { begin, end } = each.recording;
      const hours = each.continuous ? continuousHours : clipHours;

      if (
        now - each.addedAt >= 25 * minute &&
        end <= Nvr.localTime(now - 25 * minute) &&
        begin >= Nvr.localTime(now - hours * hour + 15 * minute) &&
        begin >= Nvr.localTime(each.addedAt - hours * hour + minute)
      ) {
        assert(
          present.includes(begin),
          "copied-eventually",
          `${begin} is settled and within its hours but isn't in the folder at ${now}`,
        );
      }
    }
  },
});
