/**
 * A tear model of paired devices: codes made, devices pairing with them (two
 * at once too), signing in, being unpaired, and the server pairing a device
 * for itself, with time passing on a test clock. A code pairs one device,
 * and only before it's out of time; a device signs in until it's unpaired;
 * the saved file matches who's paired; and the server keeps one device for
 * itself.
 *
 * @module
 */
import { BunServices } from "@effect/platform-bun";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  Clock,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  ManagedRuntime,
  Option,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";
import { Devices } from "./Devices.ts";
import { Identity } from "./Identity.ts";

const start = Date.UTC(2026, 11, 13, 12);

type Act =
  | { op: "code" }
  | { op: "pair"; pick: "latest" | "first" | "wrong" }
  | { op: "revoke"; pick: 0 | 1 }
  | { op: "auth"; pick: 0 | 1 }
  | { op: "own" }
  | { op: "wait"; seconds: 60 | 290 | 600 };

/** What one action did, with when it started and ended in order. */
interface Entry {
  readonly op: Act["op"];
  readonly from: number;
  readonly to: number;
  readonly at: number;
  readonly code?: string;
  readonly id?: string;
  readonly ok?: boolean;
  readonly expires?: number;
}

interface Snap {
  readonly log: ReadonlyArray<Entry>;
  readonly listed: ReadonlyArray<string>;
  readonly saved: ReadonlyArray<string>;
  readonly homeAssistants: number;
}

interface Paired {
  readonly token: string;
  readonly id: string;
}

const open = async (dataDir: string) => {
  const log: Array<Entry> = [];
  const codes: Array<{ code: string; expires: number }> = [];
  const paired: Array<Paired> = [];
  let order = 0;
  const names = new Map<string, string>();

  const name = (value: string) => {
    const known = names.get(value);

    if (known !== undefined) return known;

    const made = `n${names.size + 1}`;

    names.set(value, made);

    return made;
  };

  const config = ConfigProvider.layer(
    ConfigProvider.fromUnknown({ KESTREL_STATE: dataDir }),
  );

  const runtime = ManagedRuntime.make(
    Devices.layer.pipe(
      Layer.provide(Identity.layer({ hostname: "127.0.0.1", port: 7380 })),
      Layer.provideMerge(config),
      Layer.provideMerge(TestClock.layer()),
      Layer.provideMerge(BunServices.layer),
    ),
  );

  await runtime.runPromise(
    TestClock.setTime(start).pipe(Effect.andThen(Devices)),
  );

  return {
    runtime,
    log,
    codes,
    paired,
    dataDir,
    name,
    next: () => (order += 1),
  };
};

type App = Awaited<ReturnType<typeof open>>;

const Saved = Schema.fromJsonString(
  Schema.Struct({
    devices: Schema.Array(Schema.Struct({ id: Schema.String })),
  }),
);

const pickCode = (app: App, pick: "latest" | "first" | "wrong") => {
  if (pick === "wrong") return "0000-0000";

  const picked = pick === "latest" ? app.codes.at(-1) : app.codes.at(0);

  return picked?.code ?? "0000-0000";
};

const run = (app: App, action: Act) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const from = app.next();
    const at = yield* Clock.currentTimeMillis;

    const done = (entry: Omit<Entry, "from" | "to" | "at" | "op">) => {
      const named: Omit<Entry, "from" | "to" | "at" | "op"> = {
        ...entry,
        code: app.name(entry.code ?? ""),
        id: app.name(entry.id ?? ""),
      };

      app.log.push({
        op: action.op,
        from,
        to: app.next(),
        at,
        ...named,
      });
    };

    if (action.op === "code") {
      const made = yield* devices.code;
      const expires = Date.parse(made.expires);

      app.codes.push({ code: made.code, expires });
      done({ code: made.code, expires });

      return;
    }

    if (action.op === "pair") {
      const code = pickCode(app, action.pick);

      const result = yield* Effect.result(
        devices.pair({ code, name: "Browser", kind: "browser" }),
      );

      if (Result.isSuccess(result)) {
        app.paired.push({
          token: result.success.token,
          id: result.success.device.id,
        });
        done({ code, id: result.success.device.id, ok: true });
      } else {
        done({ code, ok: false });
      }

      return;
    }

    if (action.op === "revoke" || action.op === "auth") {
      const target = app.paired[action.pick];

      if (target === undefined) return;

      if (action.op === "revoke") {
        const result = yield* Effect.result(devices.revoke(target.id));

        done({ id: target.id, ok: Result.isSuccess(result) });

        return;
      }

      const who = yield* devices.authenticate(target.token);

      done({ id: target.id, ok: Option.isSome(who) });

      return;
    }

    if (action.op === "own") {
      yield* devices.own("home-assistant", "Home Assistant", "ha.token");
      done({});

      return;
    }

    yield* TestClock.adjust(action.seconds * 1000);
  });

let opened = 0;

const devices = host<App, Act, null, Snap>({
  open: (ctx) => open(`${ctx.dataDir}/devices-${(opened += 1)}`),
  act: async (app, action) => {
    await app.runtime.runPromise(run(app, action));

    return null;
  },
  observe: (app) =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const service = yield* Devices;
        const listed = yield* service.list;

        const text = yield* fs
          .readFileString(`${app.dataDir}/devices.json`)
          .pipe(Effect.orElseSucceed(() => '{"devices":[]}'));

        const parsed = Schema.decodeUnknownOption(Saved)(text);

        const saved = Option.match(parsed, {
          onNone: () => ["unreadable"],
          onSome: (file) => file.devices.map((each) => each.id),
        });

        return {
          log: [...app.log],
          listed: listed.map((each) => app.name(each.id)).toSorted(),
          saved: saved.map((each) => app.name(each)).toSorted(),
          homeAssistants: listed.filter(
            (each) => each.kind === "home-assistant",
          ).length,
        };
      }),
    ),
  close: (app) => app.runtime.dispose(),
});

const acts: Array<Choice<Act>> = [
  choice<Act>({ op: "code" }, 3),
  choice<Act>({ op: "pair", pick: "latest" }, 4),
  choice<Act>({ op: "pair", pick: "first" }, 2),
  choice<Act>({ op: "pair", pick: "wrong" }),
  choice<Act>({ op: "revoke", pick: 0 }, 2),
  choice<Act>({ op: "revoke", pick: 1 }),
  choice<Act>({ op: "auth", pick: 0 }, 3),
  choice<Act>({ op: "auth", pick: 1 }, 3),
  choice<Act>({ op: "wait", seconds: 60 }),
  choice<Act>({ op: "wait", seconds: 290 }),
  choice<Act>({ op: "wait", seconds: 600 }),
];

export default test<Act, undefined, { devices: typeof devices }>({
  id: "server-devices",
  maxSteps: 12,
  concurrency: 2,
  hosts: { devices },
  choices: () => acts,
  act: (w, action) => {
    w.hosts.devices.send(action);
  },
  check: (w) => {
    const { log, listed, saved, homeAssistants } = w.snapshots.devices;
    const used = new Set<string>();
    const expiry = new Map<string, number>();

    for (const entry of log) {
      if (entry.op === "code" && entry.code !== undefined) {
        expiry.set(entry.code, entry.expires ?? 0);
      }
    }

    for (const entry of log) {
      if (
        entry.op === "pair" &&
        entry.ok === true &&
        entry.code !== undefined
      ) {
        assert(
          !used.has(entry.code),
          "code-once",
          `${entry.code} paired more than one device`,
        );

        used.add(entry.code);

        assert(
          entry.at < (expiry.get(entry.code) ?? 0),
          "code-expires",
          `${entry.code} paired at ${entry.at}, after it ran out at ${expiry.get(entry.code)}`,
        );
      }

      if (entry.op === "auth" && entry.ok === true) {
        const gone = log.find(
          (other) =>
            other.op === "revoke" &&
            other.ok === true &&
            other.id === entry.id &&
            other.to < entry.from,
        );

        assert(
          gone === undefined,
          "unpaired-stays-out",
          `device ${entry.id} signed in after it was unpaired`,
        );
      }
    }

    assert(
      JSON.stringify(listed) === JSON.stringify(saved),
      "saved-matches",
      `paired ${JSON.stringify(listed)} but saved ${JSON.stringify(saved)}`,
    );

    assert(
      homeAssistants <= 1,
      "one-for-itself",
      `${homeAssistants} Home Assistant devices are paired`,
    );
  },
});
