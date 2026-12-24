/**
 * What search by description keeps (timmo001/kestrel#42), a folder a day in
 * `search/` in the state folder, only your account can read: a picture of each
 * find, and a line each in `finds.jsonl` with its details and embedding. A
 * line holds both and is written after its picture, so neither can be paired
 * with another find's. Days past 30 are dropped, then the oldest past 1 GB.
 *
 * @module
 */
import { CameraId, type LocalDate } from "@timmo001/kestrel-core";
import {
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Semaphore,
} from "effect";
import { localDate } from "./EventStore.ts";
import { stateFolder } from "./Folders.ts";

const keepDays = 30;

/** The most it takes in all, in bytes. */
const keepBytes = 1024 ** 3;

const pruneEvery = Duration.hours(1);

const dayFolder = /^\d{4}-\d{2}-\d{2}$/;

/** A find's id: the day it's filed under, then its own name. */
const findId = /^(\d{4}-\d{2}-\d{2})-([0-9a-f-]{36})$/;

const linesFile = "finds.jsonl";

const fields = {
  camera: CameraId,
  kind: Schema.Literals(["person", "vehicle", "animal", "parcel"]),
  zone: Schema.NullOr(Schema.String),
  /** When its picture was taken, as an ISO time. */
  time: Schema.String,
  /** How sure the detector was, or null for a find a camera reported itself. */
  score: Schema.NullOr(Schema.Number),
  /** Where it is in the picture, as fractions, or null when the camera didn't say. */
  box: Schema.NullOr(
    Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]),
  ),
  /** The detector's track, which its events carry too. */
  track: Schema.optionalKey(Schema.Number),
};

const NewFind = Schema.Struct(fields);

/** A find to keep. */
export interface NewFind extends Schema.Schema.Type<typeof NewFind> {}

const Line = Schema.Struct({
  id: Schema.String,
  ...fields,
  /** Its embedding, of length 1, its 32-bit floats as base64. */
  embedding: Schema.String,
});

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Line));

/** A kept find, with its embedding. */
export interface KeptFind extends NewFind {
  readonly id: string;
  readonly embedding: Float32Array;
}

/** An embedding's floats from their base64. */
export const floatsOf = (base64: string) => {
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));

  return new Float32Array(bytes.buffer, 0, Math.floor(bytes.length / 4));
};

const normalised = (floats: Float32Array) => {
  const length = Math.hypot(...floats) || 1;

  return floats.map((value) => value / length);
};

export class SearchStore extends Context.Service<
  SearchStore,
  {
    /** Keeps a find with its picture, a JPEG, and its embedding. */
    readonly keep: (
      find: NewFind,
      still: Uint8Array,
      embedding: Float32Array,
    ) => Effect.Effect<void>;
    /** Every find it keeps, oldest day first. */
    readonly finds: Effect.Effect<Array<KeptFind>>;
    /** A find's picture, or none when there's no such find. */
    readonly still: (id: string) => Effect.Effect<Option.Option<Uint8Array>>;
  }
>()("@timmo001/kestrel-server/SearchStore") {
  static readonly layer = Layer.effect(
    SearchStore,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = path.join(yield* stateFolder, "search");
      const writing = yield* Semaphore.make(1);

      const warn = (error: { readonly message: string }) =>
        Effect.logWarning(`Couldn't keep for search: ${error.message}`);

      /** The day folders, oldest first. */
      const days = fs.readDirectory(directory).pipe(
        Effect.map((names) =>
          names.filter((name) => dayFolder.test(name)).toSorted(),
        ),
        Effect.orElseSucceed((): Array<LocalDate> => []),
      );

      const bytesOf = (date: LocalDate) =>
        fs.readDirectory(path.join(directory, date)).pipe(
          Effect.flatMap(
            Effect.forEach((name) =>
              fs.stat(path.join(directory, date, name)).pipe(
                Effect.map((info) => Number(info.size)),
                Effect.orElseSucceed(() => 0),
              ),
            ),
          ),
          Effect.map((sizes) => sizes.reduce((sum, size) => sum + size, 0)),
          Effect.orElseSucceed(() => 0),
        );

      /** Drops days past 30, then the oldest past 1 GB, keeping the newest. */
      const prune = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const cutoff = localDate(new Date(now - keepDays * 86_400_000));
        const all = yield* days;
        const old = all.filter((date) => date < cutoff);
        const left = all.filter((date) => date >= cutoff);
        const sizes = yield* Effect.forEach(left, bytesOf);

        let bytes = sizes.reduce((sum, size) => sum + size, 0);
        let from = 0;

        while (bytes > keepBytes && from < left.length - 1) {
          bytes -= sizes[from] ?? 0;
          from += 1;
        }

        yield* Effect.forEach(
          [...old, ...left.slice(0, from)],
          (date) =>
            fs
              .remove(path.join(directory, date), { recursive: true })
              .pipe(Effect.catch(warn)),
          { discard: true },
        );
      });

      yield* prune;

      yield* prune.pipe(
        Effect.delay(pruneEvery),
        Effect.forever,
        Effect.forkScoped,
      );

      const keep = Effect.fn("SearchStore.keep")(
        function* (find: NewFind, still: Uint8Array, embedding: Float32Array) {
          const date = localDate(new Date(find.time));
          const folder = path.join(directory, date);
          const name = crypto.randomUUID();
          const unit = normalised(embedding);

          yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
          yield* fs.writeFile(path.join(folder, `${name}.jpg`), still, {
            mode: 0o600,
          });

          // On a line of its own even after one that was cut off
          yield* fs.writeFileString(
            path.join(folder, linesFile),
            `\n${JSON.stringify({
              id: `${date}-${name}`,
              ...find,
              embedding: Buffer.from(unit.buffer).toString("base64"),
            })}`,
            { flag: "a", mode: 0o600 },
          );
        },
        (effect) => writing.withPermit(effect),
        Effect.catch(warn),
      );

      const finds = days.pipe(
        Effect.flatMap(
          Effect.forEach((date) =>
            fs
              .readFileString(path.join(directory, date, linesFile))
              .pipe(Effect.orElseSucceed(() => "")),
          ),
        ),
        Effect.map((texts) =>
          texts.flatMap((text) =>
            text.split("\n").flatMap((line) =>
              line === ""
                ? []
                : Option.toArray(decodeLine(line)).map((each): KeptFind => ({
                    ...each,
                    embedding: floatsOf(each.embedding),
                  })),
            ),
          ),
        ),
      );

      const still = (id: string) => {
        const [, date, name] = findId.exec(id) ?? [];

        return date === undefined || name === undefined
          ? Effect.succeedNone
          : fs
              .readFile(path.join(directory, date, `${name}.jpg`))
              .pipe(Effect.option);
      };

      return SearchStore.of({ keep, finds, still });
    }),
  );
}
