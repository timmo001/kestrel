/**
 * Property test: encoded Baichuan frames decode back to the same frames, in
 * any chunking of the byte stream.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { concat, encodeFrame, frameDecoder, MessageClass } from "./Codec.ts";

const bytes = gen
  .array(gen.int({ min: 0, max: 255 }), { minLength: 0, maxLength: 40 })
  .map((list) => Uint8Array.from(list));

const frame = gen.record({
  cmd: gen.int({ min: 0, max: 0xffffffff }),
  channel: gen.int({ min: 0, max: 255 }),
  message: gen.int({ min: 0, max: 65535 }),
  status: gen.int({ min: 0, max: 65535 }),
  messageClass: gen.constantFrom(
    MessageClass.legacy,
    MessageClass.modern,
    MessageClass.plain,
    MessageClass.download,
  ),
  extension: bytes,
  payload: bytes,
});

const decodeAll = (input: Uint8Array, sizes: ReadonlyArray<number>) => {
  const decode = frameDecoder();
  const frames: Array<unknown> = [];
  let at = 0;
  let index = 0;

  while (at < input.length) {
    const n = sizes[index++ % sizes.length] ?? 1;
    const out = decode(input.subarray(at, at + n));

    expect(out.problem).toBeUndefined();
    frames.push(
      ...out.frames.map((f) => ({
        ...f,
        extension: [...f.extension],
        payload: [...f.payload],
      })),
    );
    at += n;
  }

  return frames;
};

propTest(
  "baichuan frames round-trip through the decoder in any chunking",
  property(
    gen.array(frame, { minLength: 0, maxLength: 4 }),
    gen.array(gen.int({ min: 1, max: 60 }), { minLength: 1, maxLength: 4 }),
    (frames, sizes) => {
      const input = concat(...frames.map((f) => encodeFrame(f)));

      const expected = frames.map((f) => {
        const legacy = f.messageClass === MessageClass.legacy;

        return {
          cmd: f.cmd,
          channel: f.channel,
          message: f.message,
          status: f.status,
          extension: legacy ? [] : [...f.extension],
          payload: legacy ? [...f.extension, ...f.payload] : [...f.payload],
        };
      });

      expect(decodeAll(input, [Math.max(input.length, 1)])).toEqual(expected);
      expect(decodeAll(input, sizes)).toEqual(expected);
    },
  ),
);
