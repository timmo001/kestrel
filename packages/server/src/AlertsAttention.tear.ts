/**
 * A tear model of the alerts for what needs you: two sources losing their
 * connection and getting it back, with the error each reports changing as
 * it tries again, as a socket's does, and the server looking every 15
 * seconds. A source going down alerts once, not again each time its error
 * changes, and once things settle the phone's alert says what's true now.
 *
 * @module
 */
import { BunServices } from "@effect/platform-bun";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import type { Attention as AttentionItem } from "@timmo001/kestrel-core";
import type { PushPayload } from "@timmo001/groundwork-pwa/push";
import {
  ConfigProvider,
  Effect,
  Layer,
  ManagedRuntime,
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

type Name = "Swann" | "Hub";

/** How a source's connection is: fine, or down with the error it gives. */
type Link = "ok" | "refused" | "timed out";

type Act =
  { op: "link"; source: Name; link: Link } | { op: "wait"; seconds: number };

interface Snap {
  readonly sent: ReadonlyArray<PushPayload>;
}

interface State {
  links: Record<Name, Link>;
  /** Seconds since a link last changed, for whether the server has looked since. */
  since: number;
  /** How many pushes had been sent when each source last came back. */
  back: Record<Name, number>;
}

/** What a source says about a lost connection, as the Raysharp and Reolink sources word it. */
const itemOf = (source: Name, link: Link): Array<AttentionItem> =>
  link === "ok"
    ? []
    : [
        {
          source: source.toLowerCase(),
          level: "alert",
          kind: "connection",
          message: `Can't reach ${source}: ${link}`,
        },
      ];

const open = async (dataDir: string) => {
  const links = Effect.runSync(
    Ref.make<Record<Name, Link>>({ Swann: "ok", Hub: "ok" }),
  );

  const sent = Effect.runSync(Ref.make<ReadonlyArray<PushPayload>>([]));

  const services = Layer.mergeAll(
    Layer.mock(Sources, { kinds: [], labels: Effect.succeed([]) }),
    Layer.mock(EventStore, { live: Stream.never }),
    Layer.mock(Jobs, {}),
    Layer.mock(Attention, {
      list: Ref.get(links).pipe(
        Effect.map((now) => [
          ...itemOf("Swann", now.Swann),
          ...itemOf("Hub", now.Hub),
        ]),
      ),
    }),
    Layer.mock(AlertPictures, { take: () => Effect.succeed("picture") }),
    Layer.mock(Push, {
      routes: Layer.empty,
      clients: Effect.succeed([{ client: "phone", device: null }]),
      send: (payload) => Ref.update(sent, (all) => [...all, payload]),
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

  return { runtime, links, sent, settle };
};

type App = Awaited<ReturnType<typeof open>>;

const alerts = host<App, Act, null, Snap>({
  open: (ctx) => open(ctx.dataDir),
  act: async (app, action) => {
    await app.runtime.runPromise(
      (action.op === "link"
        ? Ref.update(app.links, (now) => ({
            ...now,
            [action.source]: action.link,
          }))
        : TestClock.adjust(action.seconds * 1000)
      ).pipe(Effect.andThen(app.settle)),
    );

    return null;
  },
  observe: (app) =>
    app.runtime.runPromise(
      Ref.get(app.sent).pipe(Effect.map((sent) => ({ sent }))),
    ),
  close: (app) => app.runtime.dispose(),
});

const names: ReadonlyArray<Name> = ["Swann", "Hub"];
const linksOf: ReadonlyArray<Link> = ["ok", "refused", "timed out"];

export default test<Act, State, { alerts: typeof alerts }>({
  id: "server-alerts-attention",
  maxSteps: 16,
  hosts: { alerts },
  state: () => ({
    links: { Swann: "ok", Hub: "ok" },
    since: 0,
    back: { Swann: 0, Hub: 0 },
  }),
  choices: (w): Array<Choice<Act>> => [
    ...names.flatMap((source) =>
      linksOf.flatMap((link) =>
        link === w.state.links[source]
          ? []
          : [choice<Act>({ op: "link", source, link })],
      ),
    ),
    choice<Act>({ op: "wait", seconds: 15 }, 3),
  ],
  act: (w, action) => {
    if (action.op === "link") {
      // Back up, it can alert again when it next goes down
      if (action.link === "ok") {
        w.state.back[action.source] = w.snapshots.alerts.sent.length;
      }

      w.state.links[action.source] = action.link;
      w.state.since = 0;
    } else {
      w.state.since += action.seconds;
    }

    w.hosts.alerts.send(action);
  },
  check: (w) => {
    const { sent } = w.snapshots.alerts;

    // Each source down alerts once, however its error changes
    for (const source of names) {
      const alerted = sent
        .slice(w.state.back[source])
        .filter(
          (each) =>
            each.level === "alert" &&
            each.body?.startsWith(`Can't reach ${source}:`) === true,
        );

      assert(
        alerted.length <= 1,
        "alerts-once-while-down",
        `${source} alerted ${alerted.length} times without coming back: ${JSON.stringify(alerted.map((each) => each.body))}`,
      );
    }

    // Once the server has looked, each source's alert on the phone says
    // whether it's down: alerting while it is, quiet or none once it isn't
    if (w.state.since < 15) return;

    for (const source of names) {
      const last = sent.findLast((each) =>
        each.body?.includes(`Can't reach ${source}:`),
      );

      const down = w.state.links[source] !== "ok";

      assert(
        down
          ? last?.level === "alert"
          : last === undefined || last.level === "passive",
        "phone-shows-what-is-down",
        `the phone shows "${last?.body}" (${last?.level}) for ${source} with ${JSON.stringify(w.state.links)}`,
      );
    }
  },
});
