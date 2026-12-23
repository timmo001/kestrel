/**
 * Pictures taken from a stand-in go2rtc that answers `frame.jpeg` over HTTP
 * and counts what's being taken.
 */
import { CameraId, RecordingSettings } from "@timmo001/kestrel-core";
import { expect, test } from "bun:test";
import { Effect, Layer, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Go2rtc, recordStream } from "./go2rtc/Go2rtc.ts";
import { Pictures } from "./Pictures.ts";
import { Sources } from "./Sources.ts";

const one = CameraId.make("swann/1");
const cameras = [one, ...[2, 3, 4].map((key) => CameraId.make(`swann/${key}`))];

const withPictures = <A, E>(
  use: (stand: {
    readonly pictures: Pictures["Service"];
    /** How many frames go2rtc was asked for, and the most at once. */
    readonly taken: () => { readonly all: number; readonly most: number };
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    let all = 0;
    let now = 0;
    let most = 0;

    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async () => {
        all += 1;
        now += 1;
        most = Math.max(most, now);
        await Bun.sleep(50);
        now -= 1;

        return new Response(`frame ${all}`);
      },
    });

    yield* Effect.addFinalizer(() => Effect.promise(() => server.stop(true)));

    // Every camera is recorded, so each picture is its recording stream's
    const pictures = yield* Pictures.pipe(
      Effect.provide(
        Pictures.layer.pipe(
          Layer.provide(
            Layer.mock(Go2rtc, {
              port: server.port ?? 0,
              rtspPort: 0,
              recordFrom: (camera) => Effect.succeed(recordStream(camera)),
            }),
          ),
          Layer.provide(
            Layer.mock(Sources, {
              off: Effect.succeed([]),
              kinds: [],
              recording: Stream.make(
                Schema.decodeUnknownSync(RecordingSettings)({ cameras }),
              ),
            }),
          ),
        ),
      ),
    );

    return yield* use({ pictures, taken: () => ({ all, most }) });
  }).pipe(Effect.scoped);

test("the same picture is taken once, until it's a few seconds old", () =>
  Effect.gen(function* () {
    yield* withPictures(({ pictures, taken }) =>
      Effect.gen(function* () {
        const ask = pictures.frame(one, { width: 480 });

        const [first, second] = yield* Effect.all([ask, ask], {
          concurrency: "unbounded",
        });

        expect(taken().all).toBe(1);
        expect(second.data).toEqual(first.data);

        yield* TestClock.adjust("4 seconds");
        yield* ask;

        expect(taken().all).toBe(2);
      }),
    );
  }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise));

test("a source has at most two pictures being taken", () =>
  withPictures(({ pictures, taken }) =>
    Effect.gen(function* () {
      yield* Effect.forEach(
        cameras,
        (camera) => pictures.frame(camera, { width: 480 }),
        { concurrency: "unbounded" },
      );

      expect(taken()).toEqual({ all: 4, most: 2 });
    }),
  ).pipe(Effect.runPromise));
