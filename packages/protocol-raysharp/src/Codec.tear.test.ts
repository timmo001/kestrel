/**
 * Property test: encoded Raysharp frames decode back to the same frames, in
 * any chunking of the byte stream.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { concat, encodeFrame, frameDecoder, type Frame } from "./Codec.ts";

const frame = gen.record({
  mode: gen.constantFrom(0, 2),
  type: gen.int({ min: 0, max: 65535 }),
  subtype: gen.int({ min: 0, max: 65535 }),
  sequence: gen.int({ min: 0, max: 0xffffffff }),
  body: gen.array(gen.int({ min: 0, max: 255 }), {
    minLength: 0,
    maxLength: 40,
  }),
});

const decodeAll = (bytes: Uint8Array, sizes: ReadonlyArray<number>) => {
  const decode = frameDecoder();
  const frames: Array<Frame> = [];
  let at = 0;
  let index = 0;

  while (at < bytes.length) {
    const n = sizes[index++ % sizes.length] ?? 1;
    const out = decode(bytes.subarray(at, at + n));

    expect(out.problem).toBeUndefined();
    frames.push(...out.frames);
    at += n;
  }

  return frames.map((f) => ({ ...f, body: [...f.body] }));
};

propTest(
  "raysharp frames round-trip through the decoder in any chunking",
  property(
    gen.array(frame, { minLength: 0, maxLength: 4 }),
    gen.array(gen.int({ min: 1, max: 50 }), { minLength: 1, maxLength: 4 }),
    (frames, sizes) => {
      const bytes = concat(
        ...frames.map((f) =>
          encodeFrame({ ...f, body: Uint8Array.from(f.body) }),
        ),
      );

      const whole = decodeAll(bytes, [Math.max(bytes.length, 1)]);
      const split = decodeAll(bytes, sizes);

      expect(
        whole.map((f) => ({
          mode: f.mode,
          type: f.type,
          subtype: f.subtype,
          sequence: f.sequence,
          body: f.body,
        })),
      ).toEqual(frames);
      expect(split).toEqual(whole);
    },
  ),
);
