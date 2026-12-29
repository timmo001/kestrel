/**
 * Checks what a Reolink camera reports as events, against a stand-in that
 * answers its HTTP API: a package and each press of a doorbell come once,
 * one odd value doesn't lose the rest, and a camera that doesn't take
 * `GetEvents` still reports people, vehicles and animals.
 */
import { expect, test } from "bun:test";
import type { CameraEvent } from "@timmo001/kestrel-core";
import { Effect, Schema } from "effect";
import { make } from "./Source.ts";

const Commands = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ cmd: Schema.String })),
);

/** What the stand-in says in one poll: `GetAiState`'s values, and `GetEvents`' `visitor`. */
interface Round {
  readonly ai: Readonly<Record<string, Schema.Json>>;
  readonly visitor: Schema.Json;
}

const state = (alarm: 0 | 1, support: 0 | 1 = 1) => ({
  alarm_state: alarm,
  support,
});

/** A camera on this machine that gives each poll the next of `rounds`, then stays on the last. */
const fakeCamera = (
  rounds: ReadonlyArray<Round>,
  events: "answers" | "refuses" | "fails",
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const asked = { polls: 0, events: 0 };
      const done = Promise.withResolvers<void>();

      const round = () =>
        rounds[Math.min(Math.max(asked.polls, 1), rounds.length) - 1];

      /** A command's value, or `null` where it's refused. */
      const answer = (cmd: string): Schema.Json => {
        switch (cmd) {
          case "Login":
            return { Token: { name: "token", leaseTime: 3600 } };
          case "GetDevInfo":
            return {
              DevInfo: {
                name: "Door",
                model: "Fake",
                firmVer: "v1",
                channelNum: 1,
              },
            };
          case "GetMdState":
            return { state: 0 };
          case "GetAiState":
            asked.polls++;

            // The rounds before this one have all been taken by now
            if (asked.polls > rounds.length) done.resolve();

            return { channel: 0, ...round()?.ai };
          case "GetEvents":
            asked.events++;

            return events === "answers"
              ? { channel: 0, ai: [], visitor: round()?.visitor ?? null }
              : null;
          default:
            return null;
        }
      };

      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const commands = Schema.decodeUnknownSync(Commands)(
            await request.text(),
          );

          const replies = commands.map(({ cmd }) => {
            const value = answer(cmd);

            return value === null
              ? {
                  cmd,
                  code: 1,
                  error: { rspCode: -9, detail: "not support" },
                }
              : { cmd, code: 0, value };
          });

          return events === "fails" &&
            commands.some(({ cmd }) => cmd === "GetEvents")
            ? new Response("", { status: 500 })
            : Response.json(replies);
        },
      });

      return { asked, done: done.promise, server };
    }),
    ({ server }) => Effect.promise(() => server.stop(true)),
  );

/** The events a camera gave over `rounds`, oldest first, and how often it was asked for `GetEvents`. */
const eventsOf = (
  rounds: ReadonlyArray<Round>,
  events: "answers" | "refuses" | "fails",
) =>
  Effect.gen(function* () {
    const camera = yield* fakeCamera(rounds, events);

    const source = yield* make({
      id: "door",
      kind: "reolink",
      name: "Door",
      enabled: true,
      settings: {
        host: `127.0.0.1:${camera.server.port}`,
        username: "user",
        password: "password",
      },
      cameras: [],
      secrets: [],
    });

    yield* Effect.promise(() => camera.done);

    const recent = yield* source.events?.recent ?? Effect.succeed([]);

    return {
      asked: camera.asked.events,
      events: recent
        .map(({ kind, active }: CameraEvent) => [kind, active])
        .toReversed(),
    };
  }).pipe(Effect.scoped, Effect.runPromise);

const quiet: Round = {
  ai: {
    people: state(0),
    vehicle: state(0),
    dog_cat: state(0),
    package: state(0),
  },
  visitor: state(0),
};

test.concurrent(
  "a package and each press of a doorbell come once, however long they stay on",
  async () => {
    const on: Round = {
      ai: { ...quiet.ai, package: state(1), crossline: [{ alarm_state: 1 }] },
      visitor: state(1),
    };

    const { events } = await eventsOf(
      [quiet, on, on, { ...on, visitor: state(0) }, on],
      "answers",
    );

    expect(events).toEqual([
      ["parcel", null],
      ["doorbell", null],
      ["doorbell", null],
    ]);
  },
  30_000,
);

test.concurrent(
  "a value Kestrel doesn't know, or a detection the camera doesn't support, is passed over alone",
  async () => {
    const { asked, events } = await eventsOf(
      [
        quiet,
        {
          ai: {
            people: state(1),
            vehicle: [{ alarm_state: 1 }],
            dog_cat: state(1, 0),
            package: "on",
          },
          visitor: state(1, 0),
        },
      ],
      "answers",
    );

    expect(events).toEqual([["person", true]]);
    expect(asked).toBeGreaterThan(0);
  },
  30_000,
);

test.concurrent.each(["refuses", "fails"] as const)(
  "a camera that %s GetEvents is asked once, and reports the rest as it did",
  async (how) => {
    const { asked, events } = await eventsOf(
      [
        quiet,
        { ...quiet, ai: { people: 1, vehicle: state(1), dog_cat: state(0) } },
        { ...quiet, ai: { people: 0, vehicle: state(1), dog_cat: state(1) } },
      ],
      how,
    );

    expect(events).toEqual([
      ["person", true],
      ["vehicle", true],
      ["person", false],
      ["animal", true],
    ]);
    expect(asked).toBe(1);
  },
  30_000,
);
