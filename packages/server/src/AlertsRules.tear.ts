/**
 * A tear model of saving each device's alert rules: devices saving at the
 * same moment, and the server starting again from what it kept on disk.
 * What it starts again with is what it had just before it stopped.
 *
 * @module
 */
// oxlint-disable-next-line timmo-effect/prefer-platform-services -- the host makes its folder before any Effect runs
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  ConfigProvider,
  Effect,
  Layer,
  ManagedRuntime,
  Option,
  Schema,
  Stream,
} from "effect";
import { Settings } from "@timmo001/kestrel-core";
import { TestClock } from "effect/testing";
import { AlertPictures } from "./AlertPictures.ts";
import { Alerts } from "./Alerts.ts";
import { Attention } from "./Attention.ts";
import { EventStore } from "./EventStore.ts";
import { Jobs } from "./Jobs.ts";
import { Push } from "./Push.ts";
import { Sources } from "./Sources.ts";

type Act =
  | { op: "save"; client: "phone" | "tablet"; attention: boolean }
  | { op: "restart" };

/** Each device's `attention` rule, by its client. */
type Rules = Record<string, boolean>;

interface Snap {
  /** Around the last restart: what the server had as it stopped, and as it started again. */
  readonly restart: { readonly before: Rules; readonly after: Rules } | null;
}

const start = async (dataDir: string) => {
  const services = Layer.mergeAll(
    Layer.mock(Sources, {
      kinds: [],
      labels: Effect.succeed([]),
      all: Effect.succeed([]),
      settings: Effect.succeed(
        Schema.decodeUnknownSync(Settings)({ sources: [], cameras: [] }),
      ),
    }),
    Layer.mock(EventStore, { live: Stream.never, days: Effect.succeed([]) }),
    Layer.mock(Jobs, {}),
    Layer.mock(Attention, { list: Effect.succeed([]) }),
    Layer.mock(AlertPictures, { take: () => Effect.succeed("picture") }),
    Layer.mock(Push, {
      routes: Layer.empty,
      clients: Effect.succeed([]),
      send: () => Effect.void,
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

  return { runtime, alerts: await runtime.runPromise(Alerts) };
};

type Server = Awaited<ReturnType<typeof start>>;

interface App {
  readonly dataDir: string;
  server: Server;
  restart: Snap["restart"];
}

const rulesOf = async (server: Server): Promise<Rules> =>
  Object.fromEntries(
    (await server.runtime.runPromise(server.alerts.list)).map((each) => [
      each.client,
      each.attention,
    ]),
  );

const perform = async (app: App, action: Act) => {
  if (action.op === "restart") {
    const before = await rulesOf(app.server);

    await app.server.runtime.dispose();
    app.server = await start(app.dataDir);
    app.restart = { before, after: await rulesOf(app.server) };

    return null;
  }

  await app.server.runtime.runPromise(
    app.server.alerts.save(
      { client: action.client, attention: action.attention, cameras: [] },
      Option.none(),
    ),
  );

  return null;
};

const server = host<App, Act, null, Snap>({
  // A folder of its own each trial, as the trial's folder can outlast it
  open: async (ctx) => {
    const dataDir = await mkdtemp(join(ctx.dataDir, "state-"));

    return { dataDir, server: await start(dataDir), restart: null };
  },
  act: perform,
  // Saves land together, as two devices saving at once; a restart after
  round: async (app, actions) => {
    const saves = actions.filter((action) => action.op === "save");
    const restarts = actions.filter((action) => action.op === "restart");
    const replies = await Promise.all(saves.map((each) => perform(app, each)));

    for (const each of restarts) replies.push(await perform(app, each));

    return replies;
  },
  observe: (app) => ({ restart: app.restart }),
  close: (app) => app.server.runtime.dispose(),
});

export default test<Act, undefined, { server: typeof server }>({
  id: "server-alerts-rules",
  maxSteps: 10,
  concurrency: 2,
  hosts: { server },
  choices: (): Array<Choice<Act>> => [
    ...(["phone", "tablet"] as const).flatMap((client) =>
      [true, false].map((attention) =>
        choice<Act>({ op: "save", client, attention }, 2),
      ),
    ),
    choice<Act>({ op: "restart" }, 2),
  ],
  act: (w, action) => {
    w.hosts.server.send(action);
  },
  check: (w) => {
    const { restart } = w.snapshots.server;

    if (restart === null) return;

    assert(
      JSON.stringify(restart.after) === JSON.stringify(restart.before),
      "restart-keeps-rules",
      `had ${JSON.stringify(restart.before)}, started again with ${JSON.stringify(restart.after)}`,
    );
  },
});
