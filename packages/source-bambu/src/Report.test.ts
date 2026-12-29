/**
 * Merging a printer's reports: P1 and A1 printers leave out what didn't
 * change, so losing it would lose the light.
 */
import { expect, test } from "bun:test";
import { Option } from "effect";
import { lightNames, lightOn, mergeReport } from "./Report.ts";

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
