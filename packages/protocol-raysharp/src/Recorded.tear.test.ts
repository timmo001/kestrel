/**
 * Property test: a download's packs give back the frames that were sent, in
 * any chunking of the byte stream and however each frame is cut into packs.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { concat, encodeFrame } from "./Codec.ts";
import { parseFrame, recordingDecoder } from "./Recorded.ts";

const frameBytes = (
  key: boolean,
  time: number,
  data: ReadonlyArray<number>,
) => {
  const bytes = new Uint8Array(40 + Math.ceil(data.length / 8) * 8);
  const fields = new DataView(bytes.buffer);

  bytes.set([0x52, 0x53, 0x46, 0x6d, key ? 0x49 : 0x50], 0);
  fields.setUint32(12, data.length, true);
  fields.setBigUint64(16, BigInt(time), true);
  fields.setUint16(32, 1920, true);
  fields.setUint16(34, 1080, true);
  bytes[36] = 15;
  bytes.set(data, 40);

  return bytes;
};

const pack = (
  type: number,
  packs: number,
  frame: number,
  words: number,
  data: Uint8Array,
) => {
  const head = new Uint8Array(12 + words * 4);
  const fields = new DataView(head.buffer);

  head[0] = words << 2;
  head[1] = type;
  fields.setUint16(2, packs, true);
  fields.setUint32(4, frame, true);
  fields.setUint16(10, data.length, true);

  return concat(head, data);
};

const reply = () =>
  encodeFrame({
    mode: 0,
    type: 131,
    subtype: 0,
    sequence: 1,
    body: new Uint8Array(0),
  });

const frame = gen.record({
  key: gen.bool(),
  time: gen.int({ min: 0, max: 1_000_000 }),
  data: gen.array(gen.int({ min: 0, max: 255 }), {
    minLength: 0,
    maxLength: 20,
  }),
  cuts: gen.array(gen.int({ min: 0, max: 60 }), { minLength: 0, maxLength: 2 }),
  words: gen.int({ min: 0, max: 2 }),
});

const feed = (bytes: Uint8Array, sizes: ReadonlyArray<number>) => {
  const decode = recordingDecoder();
  const frames: Array<ReturnType<typeof parseFrame>> = [];
  let ended = false;
  let at = 0;
  let index = 0;

  while (at < bytes.length) {
    const n = sizes[index++ % sizes.length] ?? 1;
    const out = decode(bytes.subarray(at, at + n));

    expect(out.problem).toBeUndefined();
    frames.push(...out.frames);
    ended = out.ended;
    at += n;
  }

  return { frames, ended };
};

propTest(
  "packs join into the frames sent, in any chunking, up to the end of the file",
  property(
    gen.array(frame, { minLength: 0, maxLength: 4 }),
    gen.array(gen.int({ min: 0, max: 30 }), { minLength: 1, maxLength: 4 }),
    (frames, sizes) => {
      const parts = frames.flatMap((each, number) => {
        const bytes = frameBytes(each.key, each.time, each.data);

        const at = [
          ...new Set(each.cuts.map((cut) => Math.min(cut, bytes.length))),
        ].toSorted((a, b) => a - b);

        const pieces = [0, ...at, bytes.length].flatMap((from, index, all) => {
          const to = all[index + 1];

          return to === undefined ? [] : [bytes.subarray(from, to)];
        });

        return pieces.map((piece) =>
          pack(0, pieces.length, number, each.words, piece),
        );
      });

      const bytes = concat(
        reply(),
        ...parts,
        pack(3, 0, 0, 0, new Uint8Array(0)),
        pack(0, 1, 99, 0, frameBytes(true, 5, [1])),
      );

      const whole = feed(bytes, [bytes.length]);

      const split = feed(
        bytes,
        sizes.map((size) => Math.max(1, size)),
      );

      expect(whole.ended).toBe(true);
      expect(whole.frames.map((each) => [each?.key, each?.time])).toEqual(
        frames.map((each) => [each.key, each.time]),
      );

      expect(whole.frames.map((each) => [...(each?.data ?? [])])).toEqual(
        frames.map((each) => each.data),
      );
      expect(split).toEqual(whole);
    },
  ),
);
