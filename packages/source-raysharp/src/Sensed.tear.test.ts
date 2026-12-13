/**
 * Property tests: a motion alarm's kind doesn't depend on the order the
 * recordings are listed in, and PIR wins wherever a PIR file is near.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import type { RecordingReason } from "@timmo001/kestrel-core";
import type { ChannelRecording } from "@timmo001/kestrel-protocol-raysharp";
import { expect } from "bun:test";
import { sensedAt } from "./Sensed.ts";
import { fromSeconds, toSeconds } from "./Stretches.ts";

const base = toSeconds("2026-12-31T23:59:40");

const file = gen
  .tuple(
    gen.int({ min: 0, max: 14 }),
    gen.int({ min: 0, max: 8 }),
    gen.constantFrom<RecordingReason>("normal", "motion", "PIR"),
  )
  .map(([begin, length, reason]): ChannelRecording => ({
    channel: 1,
    begin: fromSeconds(base + begin),
    end: fromSeconds(base + begin + length),
    reasons: [reason],
    bytes: null,
  }));

const files = gen.array(file, { minLength: 0, maxLength: 5 });
const at = gen.int({ min: 5, max: 20 });

propTest(
  "the kind doesn't depend on the order of the files",
  property(files, at, (found, second) => {
    const time = fromSeconds(base + second);

    expect(sensedAt(found.toReversed(), time)).toBe(sensedAt(found, time));
  }),
);

propTest(
  "a PIR file within five seconds makes it PIR, and no file leaves it open",
  property(files, file, at, (found, extra, second) => {
    const time = fromSeconds(base + second);

    expect(sensedAt([], time)).toBeUndefined();

    const near =
      toSeconds(extra.begin) <= base + second + 5 &&
      toSeconds(extra.end) >= base + second - 5;

    if (near && extra.reasons.includes("PIR")) {
      expect(sensedAt([...found, extra], time)).toBe("PIR");
    }

    if (sensedAt(found, time) === "PIR") {
      expect(sensedAt([...found, extra], time)).toBe("PIR");
    }
  }),
);
