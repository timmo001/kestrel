/**
 * A tear model of a source's cache: cameras, recorded days and a day's
 * recordings asked for in step or at the same time, the source failing and
 * mending, and time passing on a test clock. An answer is never older than
 * its time to live, and a failure is never served again once the request is
 * made after it.
 *
 * @module
 */
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { SourceUnavailable, type Source } from "@timmo001/kestrel-core";
import { Clock, Effect, ManagedRuntime, Predicate } from "effect";
import { TestClock } from "effect/testing";
import { cached } from "./SourceCache.ts";

/** Today, as the model's clock starts. */
const start = Date.UTC(2026, 11, 13, 12);

type Ask =
  | { op: "cameras" }
  | { op: "days"; month: "2026-12" | "2026-09" }
  | { op: "list"; date: "2026-12-13" | "2026-09-01" };

type Act =
  Ask | { op: "break" } | { op: "heal" } | { op: "wait"; seconds: number };

/** What a request got: when it was made, and when the source made its answer. */
interface Reply {
  readonly asked: number;
  readonly failed: boolean;
  readonly made: number;
  readonly ttl: number;
}

const isReply = (value: unknown): value is Reply =>
  Predicate.hasProperty(value, "asked");

interface Snap {
  readonly now: number;
}

const seconds = 1000;

const open = async () => {
  const state = { broken: false };

  const answer = <A>(make: (at: number) => A) =>
    Effect.gen(function* () {
      const at = yield* Clock.currentTimeMillis;

      if (state.broken) {
        return yield* new SourceUnavailable({ message: String(at) });
      }

      return make(at);
    });

  const source: Source = {
    id: "mock",
    kind: "mock",
    name: "Mock",
    connection: Effect.succeed({ connected: true, since: null, error: null }),
    attention: Effect.succeed([]),
    live: Effect.succeed([]),
    cameras: answer((at) => [
      {
        id: "mock/one",
        name: "One",
        channel: at,
        signal: null,
        live: true,
        still: false,
        recordings: true,
        events: false,
      },
    ]),
    recordings: {
      days: (month) =>
        answer((at) => [{ date: `${month}@${at}`, reasons: [] }]),
      list: (camera, date) =>
        answer((at) => [
          {
            camera,
            begin: `${date}T00:00:00`,
            end: `${date}T00:00:01`,
            reasons: [],
            bytes: at,
          },
        ]),
    },
  };

  const runtime = ManagedRuntime.make(TestClock.layer());

  await runtime.runPromise(TestClock.setTime(start));

  const kept = await runtime.runPromise(cached(source));

  return { runtime, state, kept };
};

type App = Awaited<ReturnType<typeof open>>;

const ttlOf = (ask: Ask) => {
  switch (ask.op) {
    case "cameras":
      return 10 * seconds;
    case "days":
      return (ask.month === "2026-12" ? 15 : 600) * seconds;
    case "list":
      return (ask.date === "2026-12-13" ? 15 : 600) * seconds;
  }
};

const request = (app: App, ask: Ask) => {
  switch (ask.op) {
    case "cameras":
      return app.kept.cameras.pipe(Effect.map((all) => all[0]?.channel ?? -1));
    case "days":
      return (app.kept.recordings?.days(ask.month) ?? Effect.succeed([])).pipe(
        Effect.map((all) => Number(all[0]?.date.split("@")[1])),
      );
    case "list":
      return (
        app.kept.recordings?.list("mock/one", ask.date) ?? Effect.succeed([])
      ).pipe(Effect.map((all) => all[0]?.bytes ?? -1));
  }
};

const cache = host<App, Act, Reply | null, Snap>({
  open,
  act: (app, action) =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        switch (action.op) {
          case "break":
            app.state.broken = true;

            return null;
          case "heal":
            app.state.broken = false;

            return null;
          case "wait":
            yield* TestClock.adjust(action.seconds * seconds);

            return null;
          default: {
            const asked = yield* Clock.currentTimeMillis;
            const ttl = ttlOf(action);

            return yield* request(app, action).pipe(
              Effect.map((made): Reply => ({
                asked,
                failed: false,
                made,
                ttl,
              })),
              Effect.catch((error) =>
                Effect.succeed<Reply>({
                  asked,
                  failed: true,
                  made: Number(error.message),
                  ttl,
                }),
              ),
            );
          }
        }
      }),
    ),
  observe: (app) =>
    app.runtime.runPromise(
      Clock.currentTimeMillis.pipe(Effect.map((now) => ({ now }))),
    ),
  close: (app) => app.runtime.dispose(),
});

const asks: Array<Choice<Act>> = [
  choice<Act>({ op: "cameras" }, 3),
  choice<Act>({ op: "days", month: "2026-12" }, 2),
  choice<Act>({ op: "days", month: "2026-09" }, 2),
  choice<Act>({ op: "list", date: "2026-12-13" }, 2),
  choice<Act>({ op: "list", date: "2026-09-01" }, 2),
];

const others = [
  choice<Act>({ op: "break" }),
  choice<Act>({ op: "heal" }),
  ...[1, 9, 11, 16, 700].map((seconds) =>
    choice<Act>({ op: "wait", seconds }, 2),
  ),
];

export default test<Act, undefined, { cache: typeof cache }>({
  id: "server-source-cache",
  maxSteps: 14,
  concurrency: 2,
  hosts: { cache },
  choices: () => [...asks, ...others],
  act: (w, action) => {
    w.hosts.cache.send(action);
  },
  reply: (w, sent, reply) => {
    if (!isReply(reply)) return;

    const at = `${sent.action.op}, asked at ${reply.asked}`;

    if (reply.failed) {
      assert(
        reply.made >= reply.asked,
        "failure-not-kept",
        `${at}, got a failure from ${reply.made}`,
      );
    } else {
      assert(
        reply.made + reply.ttl > reply.asked,
        "answer-not-stale",
        `${at}, got an answer made at ${reply.made}, kept past ${reply.ttl}`,
      );
    }
  },
  check: () => undefined,
});
