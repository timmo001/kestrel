/**
 * Checks how a motion alarm's kind comes from the recordings around it, from
 * what the recorder sent on 4 Dec 2026: PIR alarms reported as motion, each a
 * second after a PIR file starts.
 */
import type { RecordingReason } from "@timmo001/kestrel-core";
import type { ChannelRecording } from "@timmo001/kestrel-protocol-raysharp";
import { expect, test } from "bun:test";
import { sensedAt } from "./Sensed.ts";

const recording = (
  begin: string,
  end: string,
  reason: RecordingReason,
): ChannelRecording => ({
  channel: 1,
  begin: `2026-12-04T${begin}`,
  end: `2026-12-04T${end}`,
  reasons: [reason],
  bytes: null,
});

const day = (time: string) => `2026-12-04T${time}`;

const files = [
  recording("11:11:59", "11:14:07", "normal"),
  recording("11:14:07", "11:18:00", "PIR"),
  recording("11:18:00", "11:20:23", "normal"),
  recording("11:20:23", "11:23:42", "normal"),
];

test("an alarm a second into a PIR file is PIR", () => {
  expect(sensedAt(files, day("11:14:08"))).toBe("PIR");
});

test("an alarm just after a PIR file ends is still PIR", () => {
  expect(sensedAt(files, day("11:18:02"))).toBe("PIR");
});

test("an alarm with only normal files around it is motion", () => {
  expect(sensedAt(files, day("11:21:30"))).toBe("motion");
});

test("an alarm no file covers yet is left open", () => {
  expect(sensedAt(files, day("11:30:00"))).toBeUndefined();
});

test("a normal file ending just before an unlisted one leaves it open", () => {
  expect(sensedAt(files.slice(0, 1), day("11:14:08"))).toBeUndefined();
});
