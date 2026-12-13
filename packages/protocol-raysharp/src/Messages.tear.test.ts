/**
 * Property tests: request bodies carry their fields to the right places,
 * and replies read back what was put in them.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { reader } from "./Codec.ts";
import {
  channelParamRequest,
  colourSave,
  loginRequest,
  parseAlarm,
  parseColourPage,
  parseRecordings,
  recordQuery,
  Subtype,
  timeParts,
} from "./Messages.ts";
import type { ChannelColour } from "./Reports.ts";

const pad = (value: number) => String(value).padStart(2, "0");

const localTime = gen
  .tuple(
    gen.int({ min: 1000, max: 9999 }),
    gen.int({ min: 1, max: 12 }),
    gen.int({ min: 1, max: 28 }),
    gen.int({ min: 0, max: 23 }),
    gen.int({ min: 0, max: 59 }),
    gen.int({ min: 0, max: 59 }),
  )
  .map(
    ([year, month, day, hour, minute, second]) =>
      `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`,
  );

const text = (chars: ReadonlyArray<string>) =>
  gen
    .array(gen.constantFrom(...chars), { minLength: 0, maxLength: 40 })
    .map((each) => each.join(""));

const latin1 = text("abcXYZ019 :-éüÿ".split(""));

propTest(
  "login credentials read back from their fields, cut to 35 characters",
  property(latin1, latin1, gen.bool(), (username, password, alarms) => {
    const body = reader(loginRequest({ username, password, alarms }));

    expect(body.text(0, 36)).toBe(username.slice(0, 35));
    expect(body.text(36, 36)).toBe(password.slice(0, 35));
    expect(body.u32(76)).toBe((2 << 24) | (alarms ? 1 : 0));
  }),
);

propTest(
  "a search carries its channel and times where the recorder reads them",
  property(
    gen.int({ min: 1, max: 8 }),
    localTime,
    localTime,
    (channel, begin, end) => {
      const body = reader(recordQuery({ kind: "detail", channel, begin, end }));

      const read = (offset: number) =>
        `${body.u16(offset)}-${pad(body.u8(offset + 2))}-${pad(body.u8(offset + 3))}T${pad(body.u8(offset + 4))}:${pad(body.u8(offset + 5))}:${pad(body.u8(offset + 6))}`;

      expect(body.u32(0)).toBe(channel - 1);
      expect(read(4)).toBe(begin);
      expect(read(12)).toBe(end);
      expect(timeParts(begin).year).toBe(Number(begin.slice(0, 4)));
    },
  ),
);

propTest(
  "an outline's channel mask names every channel asked for",
  property(
    gen.uniqueArray(gen.int({ min: 1, max: 32 }), {
      minLength: 0,
      maxLength: 5,
    }),
    (channels) => {
      const body = reader(
        recordQuery({
          kind: "outline",
          channels,
          begin: "2026-01-01T00:00:00",
          end: "2026-01-02T00:00:00",
        }),
      );

      const named = Array.from({ length: 32 }, (_, index) => index + 1).filter(
        (channel) => ((body.u32(0) >>> (channel - 1)) & 1) === 1,
      );

      expect(named).toEqual(channels.toSorted((a, b) => a - b));
      expect(body.u32(24)).toBe(body.u32(0));
    },
  ),
);

const record = gen.record({
  begin: localTime,
  end: localTime,
  type: gen.constantFrom(0, 1, 2, 4, 5, 0x10000, 0x40000),
  bytes: gen.int({ min: 0, max: 1000 }),
});

propTest(
  "searched records read back, and a cut-off one is left out",
  property(
    gen.array(record, { minLength: 0, maxLength: 4 }),
    gen.int({ min: 0, max: 27 }),
    (records, cut) => {
      const bytes = new Uint8Array(records.length * 28);
      const fields = new DataView(bytes.buffer);

      records.forEach((each, index) => {
        const at = index * 28;

        const put = (offset: number, time: string) => {
          const parts = timeParts(time);

          fields.setUint16(at + offset, parts.year, true);
          bytes.set(
            [parts.month, parts.day, parts.hour, parts.minute, parts.second],
            at + offset + 2,
          );
        };

        fields.setUint32(at, 28, true);
        put(4, each.begin);
        put(12, each.end);
        fields.setUint32(at + 20, each.type, true);
        fields.setUint32(at + 24, each.bytes, true);
      });

      const parsed = parseRecordings(bytes, 3);

      expect(parsed.map((each) => [each.begin, each.end, each.bytes])).toEqual(
        records.map((each) => [each.begin, each.end, each.bytes]),
      );

      const short = parseRecordings(
        bytes.subarray(0, Math.max(0, bytes.length - 1 - cut)),
        3,
      );

      expect(short.length).toBe(Math.max(0, records.length - 1));
    },
  ),
);

propTest(
  "a colour save reads back on its channel, held to the channel's range",
  property(
    gen.int({ min: 1, max: 64 }),
    gen.constantFrom<63 | 255>(63, 255),
    gen.int({ min: -5, max: 300 }),
    gen.int({ min: -5, max: 300 }),
    (channel, range, hue, sharpness) => {
      const colour: ChannelColour = {
        channel,
        hue: 0,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        sharpness: 0,
        range,
        resettable: false,
        entry: new Uint8Array(96),
      };

      const [back] = parseColourPage(colourSave(colour, { hue, sharpness }));

      expect(back?.channel).toBe(channel);
      expect(back?.hue).toBe(Math.min(range, Math.max(0, hue)));
      expect(back?.sharpness).toBe(Math.min(255, Math.max(0, sharpness)));
    },
  ),
);

propTest(
  "a channel parameter request sets one bit per channel asked for",
  property(
    gen.uniqueArray(gen.int({ min: 1, max: 40 }), {
      minLength: 0,
      maxLength: 4,
    }),
    (channels) => {
      const body = reader(channelParamRequest(channels));

      const set = Array.from({ length: 256 }, (_, index) => index + 1).filter(
        (channel) => {
          const at = 8 + ((channel - 1) >> 5) * 4;

          return ((body.u32(at) >>> ((channel - 1) & 31)) & 1) === 1;
        },
      );

      expect(set).toEqual(channels.toSorted((a, b) => a - b));
    },
  ),
);

propTest(
  "a motion report gives one event per channel it names, active as its status says",
  property(
    gen.int({ min: 1, max: 255 }),
    gen.int({ min: 0, max: 255 }),
    gen.constantFrom(Subtype.motionAlarm, Subtype.pirAlarm),
    (channels, status, subtype) => {
      const bytes = new Uint8Array(16);
      const fields = new DataView(bytes.buffer);

      fields.setUint32(0, channels, true);
      fields.setUint32(4, status & channels, true);

      const events = parseAlarm(subtype, bytes);

      expect(events.map((each) => each.channel)).toEqual(
        Array.from({ length: 8 }, (_, bit) => bit)
          .filter((bit) => ((channels >>> bit) & 1) === 1)
          .map((bit) => bit + 1),
      );

      for (const each of events) {
        const bit = (each.channel ?? 1) - 1;

        expect(each.active).toBe((((status & channels) >>> bit) & 1) === 1);
      }
    },
  ),
);
