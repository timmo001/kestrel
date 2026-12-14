/**
 * Property tests for clearing out: the byte budget and the hours spent are
 * well formed, and a prune over a generated recordings folder deletes
 * exactly the settled files past their hours, never a file written to
 * recently, never a folder without the marker, and tidies empty day folders.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { BunServices } from "@effect/platform-bun";
import { expect } from "bun:test";
import { Effect, FileSystem, Path } from "effect";
import {
  fileName,
  lengthsFile,
  localDate,
  localTime,
  marker,
} from "./Layout.ts";
import { budget, prune, spent } from "./Retention.ts";

const hour = 3_600_000;
const minute = 60_000;

const bytesCount = gen.int({ min: 0, max: 1000 });

propTest(
  "budget is never negative, never above the share, and leaves the free floor where it can",
  property(
    gen.int({ min: 1, max: 1000 }),
    gen.int({ min: 0, max: 100 }),
    gen.int({ min: 0, max: 1000 }),
    gen.int({ min: 0, max: 1000 }),
    gen.int({ min: 0, max: 1000 }),
    (total, share, freeRaw, usedRaw, spareRaw) => {
      const free = Math.min(freeRaw, total);
      const used = Math.min(usedRaw, total - free);
      const result = budget({ diskShare: share }, { total, free }, used);

      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual((total * share) / 100);

      // Using the whole budget must leave at least the floor free, unless it's already below it
      const leftFree = free + used - result;

      expect(leftFree >= total * 0.05 - 1e-9 || result === 0).toBe(true);

      // On btrfs, what's written on top of today's files never passes the spare room
      const spare = budget(
        { diskShare: share },
        { total, free, spare: spareRaw },
        used,
      );

      expect(spare).toBeLessThanOrEqual(result);
      expect(spare <= used + spareRaw || spare === 0).toBe(true);
    },
  ),
);

propTest(
  "spent grows with age, is 0 at the start, and 1 at the end of the hours",
  property(
    gen.int({ min: 1, max: 100 }),
    gen.int({ min: 1, max: 100 }),
    gen.bool(),
    gen.int({ min: 0, max: 1000 }),
    (continuousHours, clipHours, continuous, age) => {
      const options = { continuousHours, clipHours };
      const file = { time: 1_000_000, continuous };
      const hours = continuous ? continuousHours : clipHours;

      expect(spent(options, file, file.time)).toBe(0);
      expect(spent(options, file, file.time + hours * hour)).toBe(1);

      expect(
        spent(options, file, file.time + age * minute),
      ).toBeLessThanOrEqual(
        spent(options, file, file.time + (age + 1) * minute),
      );
    },
  ),
);

const camera = gen.constantFrom("cam-a", "cam-b/1");

const fileSpec = gen.record({
  camera,
  continuous: gen.bool(),
  // How long ago it started, in 10 minute steps, never within one of a boundary
  startedSteps: gen.int({ min: 0, max: 60 }),
  // How long ago it was last written to, in minutes
  quiet: gen.constantFrom(0, 1, 5, 30, 600),
  bytes: bytesCount,
});

const specs = gen.array(fileSpec, { minLength: 1, maxLength: 8 });

propTest(
  "prune deletes settled expired files, keeps the rest, never touches an unmarked folder",
  property(
    specs,
    gen.int({ min: 1, max: 6 }),
    gen.int({ min: 1, max: 6 }),
    gen.bool(),
    async (list, continuousHours, clipHours, markerOnB) => {
      const result = await Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* fs.makeTempDirectory({ prefix: "kestrel-tear-" });
        const now = Date.now();

        yield* Effect.addFinalizer(() =>
          fs
            .remove(folder, { recursive: true, force: true })
            .pipe(Effect.ignore),
        );

        const made: Array<{
          file: string;
          expected: "gone" | "kept";
          marked: boolean;
        }> = [];

        for (const spec of list) {
          const root = path.join(folder, ...spec.camera.split("/"));
          const marked = spec.camera === "cam-a" || markerOnB;
          const start = now - spec.startedSteps * 10 * minute - 5 * minute;
          const day = path.join(root, localDate(start));

          yield* fs.makeDirectory(day, { recursive: true });

          if (marked) yield* fs.writeFileString(path.join(root, marker), "");

          const file = path.join(
            day,
            fileName(
              localTime(start).slice(11),
              spec.continuous ? [] : ["motion"],
            ),
          );

          // Two files in one second collide by name, which the real layout rules out
          const exists = yield* fs.exists(file);

          if (exists) continue;

          yield* fs.writeFile(file, new Uint8Array(spec.bytes));

          const modified = new Date(now - spec.quiet * minute);

          yield* fs.utimes(file, modified, modified);

          const hours = spec.continuous ? continuousHours : clipHours;
          const expired = start < now - hours * hour;

          made.push({
            file,
            marked,
            expected: marked && expired && spec.quiet > 2 ? "gone" : "kept",
          });
        }

        yield* prune({
          folder,
          continuousHours,
          clipHours,
          diskShare: 100,
        });

        const outcome: Array<{
          expected: string;
          actual: string;
          file: string;
        }> = [];

        for (const item of made) {
          outcome.push({
            file: item.file,
            expected: item.expected,
            actual: (yield* fs.exists(item.file)) ? "kept" : "gone",
          });
        }

        return outcome;
      }).pipe(
        Effect.scoped,
        Effect.provide(BunServices.layer),
        Effect.runPromise,
      );

      for (const item of result) {
        expect(item.actual).toBe(item.expected);
      }
    },
  ),
);

propTest(
  "prune removes a day folder only when nothing but the lengths file is left",
  property(gen.bool(), gen.bool(), async (keepOne, withLengths) => {
    const left = await Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* fs.makeTempDirectory({ prefix: "kestrel-tear-" });
      const now = Date.now();
      const old = now - 48 * hour;
      const day = path.join(folder, "cam", localDate(old));
      const stale = new Date(now - 30 * minute);

      yield* Effect.addFinalizer(() =>
        fs.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore),
      );

      yield* fs.makeDirectory(day, { recursive: true });
      yield* fs.writeFileString(path.join(folder, "cam", marker), "");

      const gone = path.join(day, fileName(localTime(old).slice(11), []));
      const other = path.join(day, "note.txt");

      yield* fs.writeFileString(gone, "x");
      yield* fs.utimes(gone, stale, stale);

      if (keepOne) yield* fs.writeFileString(other, "x");

      if (withLengths)
        yield* fs.writeFileString(path.join(day, lengthsFile), "{}");

      yield* prune({
        folder,
        continuousHours: 1,
        clipHours: 1,
        diskShare: 100,
      });

      return {
        goneFile: yield* fs.exists(gone),
        dayFolder: yield* fs.exists(day),
      };
    }).pipe(
      Effect.scoped,
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );

    expect(left.goneFile).toBe(false);
    expect(left.dayFolder).toBe(keepOne);
  }),
);
