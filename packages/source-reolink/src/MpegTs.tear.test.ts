/**
 * Property tests for the MPEG transport stream writer: whatever frames go
 * in, the output is whole 188 byte packets with counters that run on across
 * frames, tables a reader can start from at each key frame, and PES packets
 * that read back with the frame's bytes and its time.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { clockRate, writer, type TsFrame } from "./MpegTs.ts";

const wrap = 2 ** 33;

interface Packet {
  readonly pid: number;
  readonly start: boolean;
  readonly counter: number;
  readonly hasPayload: boolean;
  readonly flags: number | undefined;
  readonly pcr: number | undefined;
  readonly payload: Uint8Array;
}

const parse = (bytes: Uint8Array): Array<Packet> => {
  const packets: Array<Packet> = [];

  for (let at = 0; at < bytes.length; at += 188) {
    const packet = bytes.subarray(at, at + 188);
    const control = ((packet[3] ?? 0) >> 4) & 3;
    let from = 4;
    let flags: number | undefined;
    let pcr: number | undefined;

    if (control & 2) {
      const length = packet[4] ?? 0;

      if (length > 0) {
        flags = packet[5];

        if ((flags ?? 0) & 0x10) {
          const field = packet.subarray(6, 12);

          pcr =
            (field[0] ?? 0) * 2 ** 25 +
            (field[1] ?? 0) * 2 ** 17 +
            (field[2] ?? 0) * 2 ** 9 +
            (field[3] ?? 0) * 2 +
            ((field[4] ?? 0) >> 7);
        }
      }

      from = 5 + length;
    }

    packets.push({
      pid: (((packet[1] ?? 0) & 0x1f) << 8) | (packet[2] ?? 0),
      start: ((packet[1] ?? 0) & 0x40) !== 0,
      counter: (packet[3] ?? 0) & 15,
      hasPayload: (control & 1) !== 0,
      flags,
      pcr,
      payload: control & 1 ? packet.subarray(from) : new Uint8Array(),
    });
  }

  return packets;
};

const crcOf = (bytes: Uint8Array) => {
  let crc = 0xffffffff;

  for (const byte of bytes) {
    crc ^= byte << 24;

    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
    }
  }

  return crc >>> 0;
};

const ptsOf = (field: Uint8Array) =>
  (((field[0] ?? 0) >> 1) & 7) * 2 ** 30 +
  (field[1] ?? 0) * 2 ** 22 +
  (((field[2] ?? 0) >> 1) & 0x7f) * 2 ** 15 +
  (field[3] ?? 0) * 2 ** 7 +
  ((field[4] ?? 0) >> 1);

const frameOf = gen
  .record({
    key: gen.bool(),
    jump: gen.constantFrom(0, 1, 3600, 3600, 90_000, 2 ** 31, 2 ** 33 - 1),
    size: gen.constantFrom(
      0,
      1,
      2,
      160,
      168,
      169,
      175,
      176,
      177,
      182,
      183,
      184,
      185,
      366,
      367,
      368,
      1000,
      70_000,
    ),
    fill: gen.int({ min: 1, max: 255 }),
  })
  .map(({ key, jump, size, fill }) => ({ key, jump, size, fill }));

const build = (
  specs: ReadonlyArray<{
    key: boolean;
    jump: number;
    size: number;
    fill: number;
  }>,
  base: number,
) => {
  let time = base;

  return specs.map((spec): TsFrame => {
    time += spec.jump;

    return {
      key: spec.key,
      time,
      data: new Uint8Array(spec.size).fill(spec.fill),
    };
  });
};

propTest(
  "frames come out as whole packets with running counters and readable PES",
  property(
    gen.array(frameOf, { minLength: 1, maxLength: 8 }),
    gen.constantFrom(0, 1, clockRate * 10, 2 ** 33 - 5, 2 ** 40),
    gen.constantFrom("H264", "H265"),
    (specs, base, codec) => {
      const write = writer(codec);
      const frames = build(specs, base);
      const counters = new Map<number, number>();

      for (const frame of frames) {
        const bytes = write(frame);

        expect(bytes.length % 188).toBe(0);

        const packets = parse(bytes);

        for (const packet of packets) {
          expect(bytes[packets.indexOf(packet) * 188]).toBe(0x47);

          if (packet.hasPayload) {
            const last = counters.get(packet.pid);

            if (last !== undefined) {
              expect(packet.counter).toBe((last + 1) % 16);
            }

            counters.set(packet.pid, packet.counter);
          }
        }

        // Tables first at a key frame, none otherwise
        const pids = packets.map((packet) => packet.pid);

        expect(pids.slice(0, 2)).toEqual(
          frame.key ? [0, 0x1000] : [0x100, ...pids.slice(1, 2)],
        );
        expect(pids.filter((pid) => pid !== 0x100).length).toBe(
          frame.key ? 2 : 0,
        );

        for (const table of packets.filter((packet) => packet.pid !== 0x100)) {
          const length =
            3 +
            ((((table.payload[2] ?? 0) & 0x0f) << 8) | (table.payload[3] ?? 0));

          const section = table.payload.subarray(1, 1 + length);
          const view = new DataView(Uint8Array.from(section).buffer);

          expect(crcOf(section.subarray(0, -4))).toBe(
            view.getUint32(length - 4),
          );

          expect(
            table.payload.subarray(1 + length).every((byte) => byte === 0xff),
          ).toBe(true);
        }

        const video = packets.filter((packet) => packet.pid === 0x100);
        const first = video[0];

        expect(first?.start).toBe(true);
        expect(video.slice(1).every((packet) => !packet.start)).toBe(true);
        expect(first?.flags !== undefined && (first.flags & 0x40) !== 0).toBe(
          frame.key,
        );

        const expectedTime = frame.time % wrap;

        expect(first?.pcr).toBe((expectedTime - clockRate / 10 + wrap) % wrap);

        const pes = new Uint8Array(
          video.reduce((size, packet) => size + packet.payload.length, 0),
        );

        let at = 0;

        for (const packet of video) {
          pes.set(packet.payload, at);
          at += packet.payload.length;
        }

        expect([...pes.subarray(0, 4)]).toEqual([0, 0, 1, 0xe0]);
        expect(ptsOf(pes.subarray(9, 14))).toBe(expectedTime);
        expect(pes.length).toBe(14 + frame.data.length);
        expect([...pes.subarray(14)]).toEqual([...frame.data]);
      }
    },
  ),
);
