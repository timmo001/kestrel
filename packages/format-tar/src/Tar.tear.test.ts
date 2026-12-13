/**
 * Property test: any list of files written as a tar archive reads back with
 * the same paths, sizes and bytes, whether read whole or cut into chunks.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { Effect, Stream } from "effect";
import { fromBytes, read, write } from "./index.ts";

const segment = gen.stringOf(
  gen.constantFrom("a", "b", "z", "0", "-", ".", "_", " ", "é", "猫"),
  { minLength: 1, maxLength: 30 },
);

const path = gen.oneOf(
  gen
    .array(segment, { minLength: 1, maxLength: 8 })
    .map((parts) => `p${parts.join("/")}`),
  gen.int({ min: 96, max: 104 }).map((n) => "a".repeat(n)),
);

const size = gen.constantFrom(0, 1, 100, 511, 512, 513, 1023, 1024, 1025, 3000);

const entries = gen.array(
  gen.tuple(path, size, gen.int({ min: 0, max: 255 })),
  {
    minLength: 0,
    maxLength: 4,
  },
);

const collect = (stream: Stream.Stream<Uint8Array, unknown>) =>
  Stream.runCollect(stream).pipe(Effect.map((chunks) => Buffer.concat(chunks)));

const rechunked = (bytes: Uint8Array, sizes: ReadonlyArray<number>) => {
  const chunks: Array<Uint8Array> = [];
  let at = 0;
  let index = 0;

  while (at < bytes.length) {
    const n = sizes[index++ % sizes.length] ?? 1;

    chunks.push(bytes.subarray(at, at + n));
    at += n;
  }

  return Stream.fromIterable(chunks);
};

propTest(
  "tar write then read round-trips paths, sizes and bytes in any chunking",
  property(
    entries,
    gen.array(gen.int({ min: 1, max: 700 }), { minLength: 1, maxLength: 4 }),
    async (list, sizes) => {
      const files = list.map(([p, n, seed], index) => ({
        path: p,
        bytes: Uint8Array.from(
          { length: n },
          (_, i) => (i * 7 + seed + index) & 255,
        ),
      }));

      const archive = await collect(
        write(
          Stream.fromIterable(
            files.map((f) => fromBytes(f.path, f.bytes, { modified: 0 })),
          ),
        ),
      ).pipe(Effect.runPromise);

      expect(archive.length % 512).toBe(0);

      const seen: Array<{ path: string; size: number; bytes: Array<number> }> =
        [];

      const count = await read(rechunked(archive, sizes), (entry) =>
        collect(entry.data).pipe(
          Effect.map((data) => {
            seen.push({ path: entry.path, size: entry.size, bytes: [...data] });
          }),
        ),
      ).pipe(Effect.runPromise);

      expect(count).toBe(files.length);
      expect(seen).toEqual(
        files.map((f) => ({
          path: f.path,
          size: f.bytes.length,
          bytes: [...f.bytes],
        })),
      );
    },
  ),
);
