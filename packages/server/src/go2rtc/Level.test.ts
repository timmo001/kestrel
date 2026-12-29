/**
 * Which level a small stream is marked at, from what ffmpeg says of it.
 *
 * @module
 */
import { expect, test } from "bun:test";
import { markingOf } from "./Level.ts";

/** ffmpeg's output for a stream, cut to the lines that are read. */
const output = (stream: {
  readonly level: number;
  readonly across: number;
  readonly down: number;
  readonly rate: string;
}) =>
  [
    `  Stream #0:0: Video: h264 (High), yuv420p(progressive), ${stream.across * 16}x${stream.down * 16}, ${stream.rate}, 90k tbn, start 0.167000`,
    ...Object.entries({
      level_idc: stream.level,
      max_num_ref_frames: 1,
      pic_width_in_mbs_minus1: stream.across - 1,
      pic_height_in_map_units_minus1: stream.down - 1,
      frame_mbs_only_flag: 1,
    }).map(
      ([name, value]) =>
        `[trace_headers @ 0x55c3] 24          ${name}                   ${value.toString(2)} = ${value}`,
    ),
  ].join("\n");

test("a level far above the stream's size and rate is brought down to what it needs", () => {
  // Reolink's doorbell and TrackMix, both sent as 5.1
  expect(
    markingOf(output({ level: 51, across: 40, down: 30, rate: "30 tbr" })),
  ).toEqual({ level: 30 });

  expect(
    markingOf(
      output({ level: 51, across: 56, down: 32, rate: "15 fps, 25 tbr" }),
    ),
  ).toEqual({ level: 31 });
});

test("a level that's already right stays, and one too low is raised", () => {
  // Swann's 352×288 at 2.0, which needs no more than 1.3
  expect(
    markingOf(output({ level: 20, across: 22, down: 18, rate: "25 tbr" })),
  ).toEqual({ level: null });

  expect(
    markingOf(output({ level: 20, across: 80, down: 45, rate: "30 fps" })),
  ).toEqual({ level: 31 });
});

test("a stream that isn't H.264 gets none, and one never reached is asked again", () => {
  expect(
    markingOf(
      "  Stream #0:0: Video: hevc (Main), yuv420p(tv), 640x480, 25 fps",
    ),
  ).toBeNull();

  expect(markingOf("Connection refused")).toBeUndefined();
});
