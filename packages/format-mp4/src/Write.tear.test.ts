/**
 * Property tests for MP4 writing and reading: frames written with `toMp4`
 * and read back with `frames`, `info` and `keyFrameAt` keep their count, key
 * flags, bytes and timing, and the frames the writer drops are exactly the
 * ones it says it does.
 *
 * @module
 */
import type { RecordedFrame } from "@timmo001/kestrel-core";
import { Gen, gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { BunServices } from "@effect/platform-bun";
import { expect } from "bun:test";
import { Effect, FileSystem, Path, Stream } from "effect";
import { frames, info, keyFrameAt } from "./Read.ts";
import { toMp4 } from "./Write.ts";

const sps = [
  0x67, 0x42, 0xc0, 0x0a, 0xda, 0x25, 0xb0, 0x11, 0x00, 0x00, 0x03, 0x00, 0x01,
  0x00, 0x00, 0x03, 0x00, 0x0a, 0x0f, 0x12, 0x26, 0xa0,
];

const pps = [0x68, 0xce, 0x0f, 0xc8];
const start = [0, 0, 0, 1];

interface Spec {
  readonly key: boolean;
  /** Microseconds after the frame before it, which may be none or backwards. */
  readonly gap: number;
  readonly pad: number;
}

const frameOf = (spec: Spec, time: number, index: number): RecordedFrame => ({
  key: spec.key,
  codec: "h264",
  time,
  width: 32,
  height: 32,
  fps: 25,
  data: new Uint8Array(
    spec.key
      ? [
          ...start,
          ...sps,
          ...start,
          ...pps,
          ...start,
          0x65,
          0x88,
          ...Array.from({ length: spec.pad }, () => 0x11 + (index % 7)),
        ]
      : [
          ...start,
          0x41,
          0x9a,
          ...Array.from({ length: spec.pad }, () => 0x11 + (index % 7)),
        ],
  ),
});

const gapMs = gen.constantFrom<number>(40, 40, 40, 80, 100, 1000, 6000, 20000);
const messyMs = gen.constantFrom<number>(40, 40, 80, 6000, 0, -40, -5000);

const spec = (gaps: Gen<number>) =>
  gen.record({
    key: gen.bool(),
    gap: gaps.map((ms) => ms * 1000),
    pad: gen.int({ min: 0, max: 30 }),
  });

const base = 1_700_000_000_000_000;

const build = (specs: ReadonlyArray<Spec>) => {
  let time = base;

  return specs.map((each, index) => {
    time += index === 0 ? 0 : each.gap;

    return frameOf(each, time, index);
  });
};

/** A recording opens on a key frame, so the first of the generated ones is one. */
const recording = (first: Spec, rest: ReadonlyArray<Spec>) =>
  build([{ ...first, key: true }, ...rest]);

const joined = (chunks: ReadonlyArray<Uint8Array>) => {
  const bytes = new Uint8Array(
    chunks.reduce((size, chunk) => size + chunk.length, 0),
  );

  let at = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }

  return bytes;
};

/** Writes the frames out as an MP4 in a temporary folder and runs `use` on it. */
const withMp4 = <A, E, R>(
  input: ReadonlyArray<RecordedFrame>,
  speedUp: number,
  use: (path: string, empty: boolean) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;

    const folder = yield* fs.makeTempDirectory({ prefix: "kestrel-tear-" });

    yield* Effect.addFinalizer(() =>
      fs.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore),
    );

    const chunks = yield* toMp4(Stream.fromIterable(input), speedUp).pipe(
      Stream.runCollect,
    );

    const bytes = joined(chunks);
    const path = paths.join(folder, "recording.mp4");

    yield* fs.writeFile(path, bytes);

    return yield* use(path, bytes.length === 0);
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

const everything = (path: string) =>
  frames({ path, start: 0, from: 0, to: 1e9 }).pipe(Stream.runCollect);

const roundTrip = (input: ReadonlyArray<RecordedFrame>, speedUp: number) =>
  withMp4(input, speedUp, (path, empty) =>
    Effect.gen(function* () {
      if (empty) return { read: [], meta: undefined, keys: [] };

      const read = yield* everything(path);
      const meta = yield* info(path);

      const keys = yield* Effect.all(
        [0, 0.5, 1, 2, 5, 20, 1000].map((at) => keyFrameAt(path, at)),
      );

      return { read, meta, keys };
    }),
  );

/** The frames the writer's documented rules keep, with each one's duration. */
const expected = (input: ReadonlyArray<RecordedFrame>, speedUp: number) => {
  const first = input.findIndex((frame) => frame.key);

  if (first === -1) return [];

  const kept: Array<{ frame: RecordedFrame; gap: number }> = [];
  let previous = input[first];
  let broken = false;

  if (previous === undefined) return [];

  const usual = 1 / 25;
  const longest = Math.max(5, 2 * usual);

  const toSeconds = (a: RecordedFrame, b: RecordedFrame) =>
    (b.time - a.time) / 1e6;

  kept.push({ frame: previous, gap: 0 });

  for (const frame of input.slice(first + 1)) {
    const gap = toSeconds(previous, frame);

    if (gap <= 0) {
      broken = true;
      continue;
    }

    if (broken && !frame.key) continue;

    broken = false;

    kept.push({
      frame,
      gap: (gap > longest ? usual : gap) / speedUp,
    });

    previous = frame;
  }

  return kept;
};

propTest(
  "clean frames read back with their count, key flags, bytes and times",
  property(
    spec(gapMs),
    gen.array(spec(gapMs), { maxLength: 11 }),
    gen.constantFrom(1, 1, 2, 4),
    async (head, rest, speedUp) => {
      const input = recording(head, rest);

      const { read, meta, keys } = await Effect.runPromise(
        roundTrip(input, speedUp),
      );

      const out = [...read];
      const kept = expected(input, speedUp);

      expect(out.length).toBe(kept.length);

      let clock = 0;

      out.forEach((frame, index) => {
        const want = kept[index];

        expect(frame.key).toBe(want?.frame.key ?? !frame.key);
        expect([...frame.data]).toEqual([...(want?.frame.data ?? [])]);

        clock += want?.gap ?? 0;

        expect(Math.abs(frame.time - clock * 1e6)).toBeLessThan(2000);
      });

      const total = out.at(-1);

      expect(meta?.width).toBe(32);

      expect(
        Math.abs(
          (meta?.duration ?? -1) -
            ((total?.time ?? 0) / 1e6 + 1 / 25 / speedUp),
        ),
      ).toBeLessThan(0.01);

      for (const found of keys) {
        expect(found).not.toBeNull();
      }
    },
  ),
);

propTest(
  "messy timestamps drop only what the writer says it drops",
  property(
    gen.array(spec(messyMs), { minLength: 1, maxLength: 12 }),
    async (specs) => {
      const input = build(specs);
      const { read } = await Effect.runPromise(roundTrip(input, 1));
      const out = [...read];
      const kept = expected(input, 1);

      expect(out.length).toBe(kept.length);

      expect(out.map((frame) => frame.key)).toEqual(
        kept.map((each) => each.frame.key),
      );

      for (let index = 1; index < out.length; index++) {
        expect(out[index]?.time ?? 0).toBeGreaterThan(
          out[index - 1]?.time ?? 0,
        );
      }
    },
  ),
);

propTest(
  "keyFrameAt finds a key frame at or before the time asked",
  property(
    spec(gapMs),
    gen.array(spec(gapMs), { maxLength: 11 }),
    gen.int({ min: 0, max: 400 }),
    async (head, rest, tenths) => {
      const input = recording(head, rest);
      const at = tenths / 10;

      const { read, found } = await Effect.runPromise(
        withMp4(input, 1, (path) =>
          Effect.gen(function* () {
            return {
              read: yield* everything(path),
              found: yield* keyFrameAt(path, at),
            };
          }),
        ),
      );

      const times = [...read].flatMap((frame) =>
        frame.key ? [frame.time / 1e6] : [],
      );

      const wanted = times.findLast((time) => time <= at + 0.002) ?? times[0];

      expect(found).not.toBeNull();
      expect(Math.abs((found ?? 0) - (wanted ?? 0))).toBeLessThan(0.002);
    },
  ),
);

propTest(
  "reading a range or key frames only picks the frames the options ask for",
  property(
    spec(gapMs),
    gen.array(spec(gapMs), { maxLength: 11 }),
    gen.int({ min: 0, max: 400 }),
    gen.int({ min: 0, max: 400 }),
    gen.constantFrom(undefined, 0.5, 1, 3, 10),
    async (head, rest, fromTenths, toTenths, every) => {
      const input = recording(head, rest);
      const from = fromTenths / 10;
      const to = Math.max(from, toTenths / 10);

      const { all, part } = await Effect.runPromise(
        withMp4(input, 1, (path) =>
          Effect.gen(function* () {
            const wholeFile = yield* everything(path);

            const chosen = yield* frames({
              path,
              start: 0,
              from,
              to,
              every,
            }).pipe(Stream.runCollect);

            return { all: [...wholeFile], part: [...chosen] };
          }),
        ),
      );

      const seconds = (frame: RecordedFrame) => frame.time / 1e6;
      const tolerance = 0.002;
      const keys = all.filter((frame) => frame.key);

      const startAt =
        keys.findLast((frame) => seconds(frame) <= from + tolerance) ?? keys[0];

      const within = all.filter(
        (frame) =>
          seconds(frame) >= seconds(startAt ?? frame) - tolerance &&
          seconds(frame) <= to + tolerance,
      );

      if (every === undefined) {
        expect(part.map((frame) => frame.time)).toEqual(
          within.map((frame) => frame.time),
        );

        return;
      }

      // The key frame `every` on from one, or failing that the next key frame
      const after = (before: RecordedFrame) => {
        const ahead = keys.findLast(
          (frame) => seconds(frame) <= seconds(before) + every + tolerance,
        );

        return ahead !== undefined && ahead.time > before.time
          ? ahead
          : keys.find((frame) => frame.time > before.time);
      };

      expect(part.every((frame) => frame.key)).toBe(true);
      expect(part[0]?.time).toBe(startAt?.time);

      for (const [index, before] of part.entries()) {
        const next = part[index + 1];

        if (next === undefined) continue;

        const wanted: number | undefined = after(before)?.time;

        expect<number | undefined>(next.time).toBe(wanted);
      }

      for (const frame of part) {
        expect(seconds(frame)).toBeLessThanOrEqual(to + tolerance);
      }

      const end = part.at(-1);
      const successor = end === undefined ? undefined : after(end);

      expect(
        successor === undefined || seconds(successor) > to + tolerance,
      ).toBe(true);
    },
  ),
);
