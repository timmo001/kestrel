/**
 * What the label on Live says for each state: a finished print with a
 * percentage, or a paused one with a time that isn't counting down, would
 * mislead, and an idle camera must show nothing.
 */
import { expect, test } from "bun:test";
import type { Activity, CameraStatus } from "@timmo001/kestrel-core";
import { statusWords } from "./status-words.ts";

const status = (
  activity: Activity | null,
  seconds: number | null = 2520,
  percent: number | null = 64,
): CameraStatus => ({
  values: [
    { key: "state", name: "State", kind: "state", value: activity },
    { key: "progress", name: "Progress", kind: "percent", value: percent },
    { key: "time_left", name: "Time left", kind: "duration", value: seconds },
    { key: "layer", name: "Layer", kind: "text", value: "84 of 130" },
  ],
});

test("each state says only what the label should, whatever else is given", () => {
  const said = (activity: Activity | null) => {
    const words = statusWords(status(activity));

    return words && [words.full, words.short, words.more, words.percent];
  };

  expect(said("running")).toEqual([
    "64% · 42 min left",
    "64% · 42m",
    "Layer 84 of 130",
    64,
  ]);

  expect(said("paused")).toEqual([
    "Paused · 64%",
    "Paused · 64%",
    "Layer 84 of 130",
    64,
  ]);

  expect(said("preparing")).toEqual(["Preparing", "Preparing", "", null]);
  expect(said("finished")).toEqual(["Finished", "Finished", "", null]);
  expect(said("failed")).toEqual(["Failed", "Failed", "", null]);
  expect(said("idle")).toBeUndefined();
  expect(said(null)).toBeUndefined();
});

test("the time left reads right at each size, and without one", () => {
  const left = (seconds: number | null, percent: number | null = 64) => {
    const words = statusWords(status("running", seconds, percent));

    return words && [words.full, words.short, words.spoken];
  };

  expect(left(0)).toEqual([
    "64% · under 1 min left",
    "64% · <1m",
    "Running, 64%, under a minute left, Layer 84 of 130",
  ]);

  expect(left(60)?.[2]).toBe("Running, 64%, 1 minute left, Layer 84 of 130");
  expect(left(7200)?.slice(0, 2)).toEqual(["64% · 2 h left", "64% · 2h"]);

  expect(left(7500)).toEqual([
    "64% · 2 h 5 min left",
    "64% · 2h 5m",
    "Running, 64%, 2 hours 5 minutes left, Layer 84 of 130",
  ]);

  expect(left(null)?.[0]).toBe("64%");
  expect(left(null, null)?.[0]).toBe("Running");
});
