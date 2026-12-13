/**
 * Property test: a media stream of stream headers, video, audio and junk
 * gives the same frames however it is cut into pieces.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { concat } from "./Codec.ts";
import { decoder, type MediaFrame } from "./Media.ts";

const ascii = (text: string) => new TextEncoder().encode(text);
const padded = (length: number) => length + ((8 - (length % 8)) % 8);

type Item =
  | { kind: "header" }
  | {
      kind: "video";
      key: boolean;
      us: number;
      data: Array<number>;
      extra: number;
    }
  | { kind: "audio"; length: number }
  | { kind: "junk"; length: number };

const item = gen.oneOf(
  gen.constant(0).map((): Item => ({ kind: "header" })),
  gen
    .record({
      key: gen.bool(),
      us: gen.int({ min: 0, max: 0xffffffff }),
      data: gen.array(gen.int({ min: 0, max: 3 }), {
        minLength: 0,
        maxLength: 40,
      }),
      extra: gen.constantFrom(0, 0, 8),
    })
    .map((video): Item => ({ kind: "video", ...video })),
  gen
    .int({ min: 0, max: 30 })
    .map((length): Item => ({ kind: "audio", length })),
  gen
    .int({ min: 1, max: 12 })
    .map((length): Item => ({ kind: "junk", length })),
);

const build = (entry: Item): Uint8Array => {
  if (entry.kind === "header") {
    const out = new Uint8Array(32);

    out.set(ascii("1001"));

    return out;
  }

  if (entry.kind === "junk") return new Uint8Array(entry.length).fill(9);

  if (entry.kind === "audio") {
    const out = new Uint8Array(8 + padded(entry.length));

    out.set(ascii("05wb"));
    new DataView(out.buffer).setUint16(4, entry.length, true);

    return out;
  }

  const out = new Uint8Array(24 + entry.extra + padded(entry.data.length));
  const fields = new DataView(out.buffer);

  out.set(ascii(entry.key ? "00dcH264" : "01dcH264"));
  fields.setUint32(8, entry.data.length, true);
  fields.setUint32(12, entry.extra, true);
  fields.setUint32(16, entry.us, true);
  out.set(entry.data, 24 + entry.extra);

  return out;
};

const read = (input: Uint8Array, sizes: ReadonlyArray<number>) => {
  const reading = decoder();
  const frames: Array<MediaFrame> = [];
  let at = 0;
  let index = 0;

  while (at < input.length) {
    const n = sizes[index++ % sizes.length] ?? 1;

    frames.push(...reading.push(input.subarray(at, at + n)));
    at += n;
  }

  frames.push(...reading.end());

  return {
    codec: reading.codec(),
    frames: frames.map((f) => ({
      key: f.key,
      us: f.microseconds,
      data: [...f.data],
    })),
  };
};

propTest(
  "media decoder gives the same frames however the stream is cut up",
  property(
    gen.array(item, { minLength: 0, maxLength: 6 }),
    gen.array(gen.int({ min: 1, max: 40 }), { minLength: 1, maxLength: 4 }),
    (items, sizes) => {
      const input = concat(...items.map(build));
      const whole = read(input, [Math.max(input.length, 1)]);

      const videos = items.filter((entry) => entry.kind === "video");

      const expected: Array<{ key: boolean; us: number; data: Array<number> }> =
        [];

      let previous: string | undefined;

      for (const v of videos) {
        if (previous !== v.data.join(",")) {
          expected.push({ key: v.key, us: v.us, data: v.data });
        }

        previous = v.data.join(",");
      }

      expect(whole.frames).toEqual(expected);
      expect(read(input, sizes)).toEqual(whole);
    },
  ),
);
