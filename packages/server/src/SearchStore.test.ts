/**
 * What search keeps, in a state folder of its own: written whole, read back
 * past a cut off line, pruned, and never read from outside the folder.
 */
import { BunServices } from "@effect/platform-bun";
import { CameraId } from "@timmo001/kestrel-core";
import { expect, test } from "bun:test";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
} from "effect";
import { SearchStore, type NewFind } from "./SearchStore.ts";

const find = (time: string): NewFind => ({
  camera: CameraId.make("swann/1"),
  kind: "person",
  zone: "Drive",
  time,
  score: 0.8,
  box: [0.1, 0.2, 0.3, 0.4],
  track: 1,
});

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

/** A local day `ago` days back, as the store names its folders. */
const dayAgo = (ago: number) => {
  const at = new Date(Date.now() - ago * 86_400_000);
  const two = (value: number) => String(value).padStart(2, "0");

  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};

/** Runs `use` with a store in `state`, as the server starting does. */
const withStore = <A, E>(
  state: string,
  use: (store: SearchStore["Service"]) => Effect.Effect<A, E>,
) =>
  SearchStore.pipe(
    Effect.flatMap(use),
    Effect.provide(
      SearchStore.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ KESTREL_STATE: state }),
          ),
        ),
      ),
    ),
    Effect.scoped,
  );

const temporary = <A, E>(
  use: (
    state: string,
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* use(
      yield* fs.makeTempDirectoryScoped({ prefix: "kestrel-search-" }),
    );
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer), Effect.runPromise);

test("a find is kept with its own embedding, past a cut off line", () =>
  temporary((state) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const time = new Date().toISOString();
      const folder = path.join(state, "search", dayAgo(0));

      yield* withStore(state, (store) =>
        store.keep(find(time), jpeg, new Float32Array([3, 4])),
      );

      // As a crash part way through writing the next one leaves it
      yield* fs.writeFileString(
        path.join(folder, "finds.jsonl"),
        '\n{"id":"cut',
        { flag: "a" },
      );

      const kept = yield* withStore(state, (store) =>
        store
          .keep(find(time), jpeg, new Float32Array([0, 2]))
          .pipe(Effect.andThen(store.finds)),
      );

      expect(kept.map((each) => [...each.embedding])).toEqual([
        [Math.fround(0.6), Math.fround(0.8)],
        [0, 1],
      ]);

      expect((yield* fs.stat(folder)).mode & 0o777).toBe(0o700);

      for (const name of yield* fs.readDirectory(folder)) {
        expect((yield* fs.stat(path.join(folder, name))).mode & 0o777).toBe(
          0o600,
        );
      }
    }),
  ));

test("a still is read only by the id of a kept find", () =>
  temporary((state) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      yield* fs.writeFileString(path.join(state, "secret.jpg"), "secret");

      yield* withStore(state, (store) =>
        Effect.gen(function* () {
          yield* store.keep(
            find(new Date().toISOString()),
            jpeg,
            new Float32Array([1]),
          );

          const [kept] = yield* store.finds;
          const still = yield* store.still(kept?.id ?? "");

          expect(Option.map(still, (data) => [...data])).toEqual(
            Option.some([...jpeg]),
          );

          for (const id of [
            "../secret",
            `${dayAgo(0)}-../../secret`,
            `${dayAgo(0)}/../../secret`,
            "2000-01-01-00000000-0000-0000-0000-000000000000",
          ]) {
            expect(Option.isNone(yield* store.still(id))).toBe(true);
          }
        }),
      );
    }),
  ));

test("starting drops days past 30, then the oldest past 1 GB", () =>
  temporary((state) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const day = (ago: number, bytes: number) =>
        Effect.gen(function* () {
          const folder = path.join(state, "search", dayAgo(ago));
          const still = path.join(folder, "still.jpg");

          yield* fs.makeDirectory(folder, { recursive: true });
          yield* fs.writeFileString(still, "");
          // Sparse, so it takes no room on the disk
          yield* fs.truncate(still, bytes);
        });

      yield* day(40, 1);
      yield* day(20, 700 * 1024 ** 2);
      yield* day(10, 700 * 1024 ** 2);
      yield* day(1, 1);

      yield* withStore(state, () => Effect.void);

      expect(
        (yield* fs.readDirectory(path.join(state, "search"))).toSorted(),
      ).toEqual([dayAgo(10), dayAgo(1)]);
    }),
  ));
