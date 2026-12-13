/**
 * A tear model of the jobs list: jobs reporting, changing state and being
 * dropped, in step or at the same time, with time passing on a test clock. A
 * job's `since` is when it went into its state, and stays while the state
 * does; a dropped job is gone from the list, which is in order of id.
 *
 * @module
 */
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { Clock, Effect, Layer, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";
import { ActivityLog } from "./ActivityLog.ts";
import type { Job } from "./Api.ts";
import { Jobs } from "./Jobs.ts";

type Id = "record:a" | "record:b" | "copy";

type State = Job["state"];

type Act =
  | { op: "report"; id: Id; state: State }
  | { op: "remove"; id: Id }
  | { op: "wait"; seconds: number };

interface Snap {
  readonly now: number;
  readonly jobs: ReadonlyArray<Job>;
  readonly broken: ReadonlyArray<string>;
}

const open = async () => {
  const runtime = ManagedRuntime.make(
    Jobs.layer.pipe(
      Layer.provide(
        Layer.mock(ActivityLog, {
          add: () => Effect.void,
          list: () => Effect.succeed([]),
        }),
      ),
      Layer.provideMerge(TestClock.layer()),
    ),
  );

  await runtime.runPromise(TestClock.setTime(Date.UTC(2026, 11, 13)));

  // Each job's state and since as last seen, to check the next look against
  const seen = new Map<string, Job>();
  const broken: Array<string> = [];

  return {
    runtime,
    seen,
    broken,
    lastLook: 0,
    touched: new Map<string, number>(),
  };
};

type App = Awaited<ReturnType<typeof open>>;

const fresh = (id: string, state: State): Job => ({
  id,
  kind: "record",
  name: id,
  state,
  detail: "",
  since: "",
});

const jobs = host<App, Act, null, Snap>({
  open,
  act: (app, action) =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const all = yield* Jobs;

        switch (action.op) {
          case "report":
            app.touched.set(action.id, (app.touched.get(action.id) ?? 0) + 1);
            yield* all.update(action.id, (job) => ({
              ...(job ?? fresh(action.id, action.state)),
              state: action.state,
            }));

            return null;
          case "remove":
            app.touched.set(action.id, (app.touched.get(action.id) ?? 0) + 2);
            yield* all.remove(action.id);

            return null;
          case "wait":
            yield* TestClock.adjust(action.seconds * 1000);

            return null;
        }
      }),
    ),
  observe: (app) =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const list = yield* (yield* Jobs).list;

        for (const job of list) {
          const before = app.seen.get(job.id);

          if (before?.state === job.state) {
            if (
              job.since !== before.since &&
              (app.touched.get(job.id) ?? 0) <= 1
            ) {
              app.broken.push(`${job.id} since moved with its state unchanged`);
            }
          } else if (Date.parse(job.since) < app.lastLook) {
            app.broken.push(
              `${job.id} changed state but since is before the last look`,
            );
          }
        }

        app.lastLook = now;
        app.touched.clear();
        app.seen.clear();

        for (const job of list) app.seen.set(job.id, job);

        return { now, jobs: list, broken: [...app.broken] };
      }),
    ),
  close: (app) => app.runtime.dispose(),
});

const ids: ReadonlyArray<Id> = ["record:a", "record:b", "copy"];
const states: ReadonlyArray<State> = ["idle", "running", "waiting", "failed"];

const choices: Array<Choice<Act>> = [
  ...ids.flatMap((id) =>
    states.map((state) => choice<Act>({ op: "report", id, state }, 2)),
  ),
  ...ids.map((id) => choice<Act>({ op: "remove", id })),
  ...[1, 60].map((seconds) => choice<Act>({ op: "wait", seconds }, 3)),
];

export default test<Act, undefined, { jobs: typeof jobs }>({
  id: "server-jobs",
  maxSteps: 16,
  concurrency: 2,
  hosts: { jobs },
  choices: () => choices,
  act: (w, action) => {
    w.hosts.jobs.send(action);
  },
  check: (w) => {
    const { jobs: list, broken, now } = w.snapshots.jobs;

    assert(broken.length === 0, "since-stays", broken.join("; "));

    assert(
      list.every(
        (job, index) => index === 0 || (list[index - 1]?.id ?? "") < job.id,
      ),
      "listed-by-id",
      list.map((job) => job.id).join(", "),
    );

    for (const job of list) {
      assert(
        Date.parse(job.since) <= now,
        "since-not-future",
        `${job.id} since ${job.since}`,
      );
    }
  },
});
