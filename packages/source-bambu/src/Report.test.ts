/**
 * Merging a printer's reports: P1 and A1 printers leave out what didn't
 * change, so losing it would lose the light. And how its print is going,
 * which mustn't take the last print's numbers for this one's.
 */
import { expect, test } from "bun:test";
import { Option } from "effect";
import {
  lightNames,
  lightOn,
  mergeReport,
  printStatus,
  type Report,
} from "./Report.ts";

const full = {
  gcode_state: "RUNNING",
  mc_percent: 41,
  lights_report: [
    { node: "chamber_light", mode: "on" },
    { node: "work_light", mode: "flashing" },
  ],
  ams: {
    tray_now: "0",
    ams: [
      {
        id: "0",
        humidity: "4",
        tray: [
          { id: "0", tray_type: "PLA" },
          { id: "1", tray_type: "PETG" },
        ],
      },
    ],
  },
};

test("a partial report keeps what it leaves out", () => {
  const merged = mergeReport(full, { mc_percent: 42 });

  expect(merged).toEqual({ ...full, mc_percent: 42 });
  expect(lightOn(merged)).toEqual(Option.some(true));
});

test("lights and trays merge one by one, and an emptied tray is cleared", () => {
  const merged = mergeReport(full, {
    lights_report: [{ node: "chamber_light", mode: "off" }],
    ams: { ams: [{ id: "0", tray: [{ id: "1" }] }] },
  });

  expect(merged).toEqual({
    ...full,
    lights_report: [
      { node: "chamber_light", mode: "off" },
      { node: "work_light", mode: "flashing" },
    ],
    ams: {
      tray_now: "0",
      ams: [
        {
          id: "0",
          humidity: "4",
          tray: [{ id: "0", tray_type: "PLA" }, { id: "1" }],
        },
      ],
    },
  });

  expect(lightOn(merged)).toEqual(Option.some(false));
});

test("only the lights inside the printer count, both of them where it has two", () => {
  const logo = { lights_report: [{ node: "work_light", mode: "on" }] };

  expect(lightOn(logo)).toEqual(Option.none());

  const two = {
    lights_report: [
      { node: "chamber_light", mode: "off" },
      { node: "chamber_light2", mode: "on" },
    ],
  };

  expect(lightOn(two)).toEqual(Option.some(true));
  expect(lightNames(two)).toEqual(["chamber_light", "chamber_light2"]);
});

const print = {
  gcode_state: "RUNNING",
  mc_percent: 64,
  mc_remaining_time: 42,
  layer_num: 84,
  total_layer_num: 130,
};

/** The values alone, in order: state, progress, time left and layer. */
const valuesOf = (report: Report) =>
  printStatus({ report, finishedAt: 0, cancelled: false }, 0).pipe(
    Option.map(({ values }) => values.map((each) => each.value)),
    Option.getOrNull,
  );

test("each state gives only the numbers that are its own print's", () => {
  const inState = (gcode_state: string) => valuesOf({ ...print, gcode_state });

  expect(inState("RUNNING")).toEqual(["running", 64, 2520, "84 of 130"]);
  expect(inState("PAUSE")).toEqual(["paused", 64, 2520, "84 of 130"]);
  expect(inState("FINISH")).toEqual(["finished", 64, null, null]);

  // These still report the last print's numbers
  expect(inState("PREPARE")).toEqual(["preparing", null, null, null]);
  expect(inState("SLICING")).toEqual(["preparing", null, null, null]);
  expect(inState("FAILED")).toEqual(["failed", null, null, null]);
  expect(inState("IDLE")).toEqual(["idle", null, null, null]);
});

test("a value that's odd or missing is left out without losing the rest", () => {
  expect(valuesOf({ ...print, mc_percent: 101 })).toEqual([
    "running",
    null,
    2520,
    "84 of 130",
  ]);

  expect(
    valuesOf({ ...print, mc_percent: "64", mc_remaining_time: -1 }),
  ).toEqual(["running", null, null, "84 of 130"]);

  expect(valuesOf({ ...print, total_layer_num: 0 })).toEqual([
    "running",
    64,
    2520,
    null,
  ]);

  expect(valuesOf({ gcode_state: "RUNNING" })).toEqual([
    "running",
    null,
    null,
    null,
  ]);

  // A state from newer firmware isn't guessed at
  expect(valuesOf({ ...print, gcode_state: "DANCING" })).toEqual([
    null,
    null,
    null,
    null,
  ]);

  // Before it's said what it's doing, there's nothing to go on
  expect(valuesOf({ mc_percent: 64 })).toBeNull();
});
