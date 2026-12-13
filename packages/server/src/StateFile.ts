/**
 * Saving what the server keeps for itself, such as its paired devices, as
 * a JSON file in the state folder: one save at a time, each of what's kept
 * as it starts, so the file never ends up older than the last change, and
 * written beside the file then moved into place, so a crash part way
 * leaves the last whole one rather than half of it.
 *
 * @module
 */
import { Effect, FileSystem, Path, Semaphore } from "effect";

/** A save of what `read` gives, to `file`, only this user able to read it. */
export const saver = Effect.fnUntraced(function* <A>(
  file: string,
  read: Effect.Effect<A>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lock = yield* Semaphore.make(1);

  return lock.withPermit(
    Effect.gen(function* () {
      const part = `${file}.${crypto.randomUUID()}.part`;

      yield* fs.makeDirectory(path.dirname(file), {
        recursive: true,
        mode: 0o700,
      });

      yield* fs.writeFileString(part, JSON.stringify(yield* read), {
        mode: 0o600,
      });

      yield* fs
        .rename(part, file)
        .pipe(
          Effect.onError(() =>
            fs.remove(part, { force: true }).pipe(Effect.ignore),
          ),
        );
    }),
  );
});
