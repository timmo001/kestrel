/**
 * A camera's picture now, at the size asked for: a frame go2rtc takes from
 * one of its streams, or the source's own still where it only has those.
 * The same picture asked for again soon is taken once, and each source has
 * only a couple being taken at a time, as an old recorder can't keep up with
 * more.
 *
 * @module
 */
import {
  type CameraId,
  cameraParts,
  type StillPicture,
} from "@timmo001/kestrel-core";
import {
  Cache,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Semaphore,
  Stream,
} from "effect";
import { NoPicture } from "./Api.ts";
import { Go2rtc, mainStream, viewsOf } from "./go2rtc/Go2rtc.ts";
import { basePath } from "./go2rtc/Proxy.ts";
import { Sources } from "./Sources.ts";

/** How long a picture gets to be taken. */
const takeFor = Duration.seconds(10);

/** How long a picture is given again to whoever asks for the same one. */
const keepFor = Duration.seconds(3);

/** The most pictures kept at once. */
const capacity = 64;

/** The most pictures taken at once from one source. */
const atOnce = 2;

/** How wide a picture is when none is asked for, enough for a notification. */
const usualWidth = 1024;

/** What's asked of a picture: how wide, and which of a camera's views. */
export interface PictureSize {
  readonly width?: number | undefined;
  readonly view?: string | undefined;
}

export class Pictures extends Context.Service<
  Pictures,
  {
    /**
     * A camera's picture now. With a width or a view, one taken in the last
     * few seconds, or still being taken, is given again.
     */
    readonly frame: (
      camera: CameraId,
      size: PictureSize,
    ) => Effect.Effect<StillPicture, NoPicture>;
    /** A JPEG from a camera's main stream, taken for this call alone, such as to keep. */
    readonly fresh: (camera: CameraId) => Effect.Effect<Uint8Array, unknown>;
  }
>()("@timmo001/kestrel-server/Pictures") {
  static readonly layer = Layer.effect(
    Pictures,
    Effect.gen(function* () {
      const go2rtc = yield* Go2rtc;
      const sources = yield* Sources;
      const limits = new Map<string, Semaphore.Semaphore>();

      // The time limit counts the taking, not the wait for a turn
      const inTurn = <A, E>(camera: CameraId, take: Effect.Effect<A, E>) =>
        Effect.suspend(() => {
          const { source } = cameraParts(camera);
          const limit = limits.get(source) ?? Semaphore.makeUnsafe(atOnce);

          limits.set(source, limit);

          return limit.withPermits(1)(take.pipe(Effect.timeout(takeFor)));
        });

      const grab = (stream: string, width: number) =>
        Effect.tryPromise(async (signal) => {
          const response = await fetch(
            `http://127.0.0.1:${go2rtc.port}${basePath}/api/frame.jpeg?src=${encodeURIComponent(stream)}&w=${width}`,
            { signal },
          );

          if (!response.ok) {
            throw new Error(`go2rtc answered ${response.status}`);
          }

          return new Uint8Array(await response.arrayBuffer());
        });

      const fresh = (camera: CameraId) =>
        inTurn(camera, grab(mainStream(camera), usualWidth));

      const taken = Effect.fn("Pictures.take")(function* (
        camera: CameraId,
        view: string | undefined,
        width: number,
      ) {
        const fromStream = (stream: string) =>
          inTurn(
            camera,
            grab(stream, width).pipe(
              Effect.map((data): StillPicture => ({
                data,
                contentType: "image/jpeg",
              })),
            ),
          );

        // From the recording settings, as opening the recording stream of a
        // camera that isn't recorded starts another session on it
        const recorded = yield* sources.recording.pipe(
          Stream.runHead,
          Effect.map(
            Option.exists((recording) => recording.cameras.includes(camera)),
          ),
        );

        // Its recording stream is already open, so the camera isn't asked for
        // anything more
        if (recorded && view === undefined) {
          return yield* fromStream(yield* go2rtc.recordFrom(camera));
        }

        const source = yield* sources.find(cameraParts(camera).source);

        const found = (yield* source.cameras).find(
          (each) => each.id === camera,
        );

        const feed =
          found?.live === true
            ? (yield* source.live).find((each) => each.camera === camera)
            : undefined;

        if (feed !== undefined) {
          if (view === undefined) {
            return yield* fromStream(mainStream(camera));
          }

          const picked = viewsOf(feed).find((each) => each.key === view);

          if (picked !== undefined) {
            return yield* fromStream(
              recorded && view === "main"
                ? yield* go2rtc.recordFrom(camera)
                : picked.live.main,
            );
          }
        } else if (
          view === undefined &&
          found?.still === true &&
          source.stills !== undefined
        ) {
          return yield* inTurn(camera, source.stills.still(camera));
        }

        return yield* new NoPicture({
          message: `There's no picture of ${camera} to take`,
        });
      });

      const answer = (
        camera: CameraId,
        view: string | undefined,
        width: number,
      ) =>
        taken(camera, view, width).pipe(
          Effect.tapError((error) =>
            Effect.logDebug(`No frame from ${camera}: ${String(error)}`),
          ),
          Effect.mapError(
            () =>
              new NoPicture({
                message: `There's no frame from ${camera} right now`,
              }),
          ),
        );

      const recent = yield* Cache.makeWith(
        (asked: {
          readonly camera: CameraId;
          readonly view: string | undefined;
          readonly width: number;
        }) => answer(asked.camera, asked.view, asked.width),
        {
          capacity,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? keepFor : 0),
        },
      );

      const frame = Effect.fn("Pictures.frame")(function* (
        camera: CameraId,
        size: PictureSize,
      ) {
        // Checked first, so turning a camera off takes effect at once
        if ((yield* sources.off).includes(camera)) {
          return yield* new NoPicture({ message: `${camera} is turned off` });
        }

        // A live alert asks with neither every couple of seconds, and a kept
        // picture would hold it back
        if (size.width === undefined && size.view === undefined) {
          return yield* answer(camera, undefined, usualWidth);
        }

        return yield* Cache.get(recent, {
          camera,
          view: size.view,
          width: size.width ?? usualWidth,
        });
      });

      return Pictures.of({ frame, fresh });
    }),
  );
}
