/**
 * A camera's picture as it alerts, so a notification can show what set it
 * off: a frame from go2rtc, at most 1024 wide, kept in the state folder for
 * a day. The alert goes out before its picture is in, so asking for one
 * still on its way waits for it. Each id is random, and the picture sits
 * behind the API's sign-in like the rest of the API. A fresh frame, kept
 * nowhere, keeps a live alert's picture up to date.
 *
 * @module
 */
import type { CameraId } from "@timmo001/kestrel-core";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  Ref,
  Schedule,
} from "effect";
import { NoPicture } from "./Api.ts";
import { stateFolder } from "./Folders.ts";
import { Go2rtc, mainStream } from "./go2rtc/Go2rtc.ts";
import { basePath } from "./go2rtc/Proxy.ts";

/** How long a picture is kept. */
const keepFor = Duration.days(1);

/** How often pictures older than that are cleared out. */
const pruneEvery = Duration.hours(1);

/** How long go2rtc gets to send a frame. */
const grabFor = Duration.seconds(10);

/** How wide a picture is at most, enough for a notification. */
const width = 1024;

/** An id `take` makes: when it was taken, in base 36, then a random UUID. */
const isId = (id: string) => /^[0-9a-z]+-[0-9a-f-]{36}$/.test(id);

/** The page a picture is at, relative to the app's root, as an alert's `image`. */
export const pictureLink = (id: string) => `api/alerts/pictures/${id}`;

/** Where a fresh frame from a camera is, relative to the app's root, such as `api/cameras/swann/3/frame`. */
export const frameLink = (camera: CameraId) => `api/cameras/${camera}/frame`;

export class AlertPictures extends Context.Service<
  AlertPictures,
  {
    /** Starts taking a camera's picture, answering its id at once. */
    readonly take: (camera: CameraId) => Effect.Effect<string>;
    /** A picture by its id, as a JPEG, waiting for one still being taken. */
    readonly read: (id: string) => Effect.Effect<Uint8Array, NoPicture>;
    /** A fresh frame from a camera now, as a JPEG, kept nowhere, such as for a live alert's picture. */
    readonly frame: (camera: CameraId) => Effect.Effect<Uint8Array, NoPicture>;
  }
>()("@timmo001/kestrel-server/AlertPictures") {
  static readonly layer = Layer.effect(
    AlertPictures,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const go2rtc = yield* Go2rtc;
      const scope = yield* Effect.scope;

      const folder = path.join(yield* stateFolder, "alert-pictures");

      const fileOf = (id: string) => path.join(folder, `${id}.jpg`);

      // The pictures still being taken, each done once it's saved or failed
      const taking = yield* Ref.make<
        ReadonlyMap<string, Deferred.Deferred<void>>
      >(new Map());

      const grab = (camera: CameraId) =>
        Effect.tryPromise(async (signal) => {
          const response = await fetch(
            `http://127.0.0.1:${go2rtc.port}${basePath}/api/frame.jpeg?src=${encodeURIComponent(mainStream(camera))}&w=${width}`,
            { signal },
          );

          if (!response.ok) {
            throw new Error(`go2rtc answered ${response.status}`);
          }

          return new Uint8Array(await response.arrayBuffer());
        }).pipe(Effect.timeout(grabFor));

      const take = Effect.fn("AlertPictures.take")(function* (
        camera: CameraId,
      ) {
        const now = yield* Clock.currentTimeMillis;
        const id = `${now.toString(36)}-${crypto.randomUUID()}`;
        const done = yield* Deferred.make<void>();

        yield* Ref.update(taking, (map) => new Map(map).set(id, done));

        const finish = Deferred.succeed(done, undefined).pipe(
          Effect.andThen(
            Ref.update(taking, (map) => {
              const next = new Map(map);

              next.delete(id);

              return next;
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const bytes = yield* grab(camera);

          yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
          yield* fs.writeFile(fileOf(id), bytes, { mode: 0o600 });
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning(
              `Couldn't take ${camera}'s picture for its alert: ${String(error)}`,
            ),
          ),
          Effect.ensuring(finish),
          Effect.forkIn(scope),
        );

        return id;
      });

      const read = Effect.fn("AlertPictures.read")(function* (id: string) {
        const missing = new NoPicture({
          message: `There's no alert picture ${id}`,
        });

        // The id becomes a file name, so it must be one `take` made
        if (!isId(id)) return yield* missing;

        const pending = (yield* Ref.get(taking)).get(id);

        if (pending !== undefined) yield* Deferred.await(pending);

        return yield* fs
          .readFile(fileOf(id))
          .pipe(Effect.mapError(() => missing));
      });

      const prune = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;

        for (const name of yield* fs.readDirectory(folder)) {
          const taken = Number.parseInt(name.split("-")[0] ?? "", 36);

          if (
            Number.isFinite(taken) &&
            now - taken > Duration.toMillis(keepFor)
          ) {
            yield* fs.remove(path.join(folder, name)).pipe(Effect.ignore);
          }
        }
      });

      yield* prune.pipe(
        Effect.ignore,
        Effect.repeat(Schedule.spaced(pruneEvery)),
        Effect.forkScoped,
      );

      const frame = (camera: CameraId) =>
        grab(camera).pipe(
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

      return AlertPictures.of({ take, read, frame });
    }),
  );
}
