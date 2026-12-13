/**
 * Property tests for the recordings layout: a file's name reads back to its
 * start time and valid tags, and whether it's continuous; and a recording's
 * name, as ffmpeg writes it with the UTC offset, reads back as exactly when
 * it started, around the clocks changing too, so no two share a name.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import {
  dayPattern,
  fileName,
  isContinuous,
  localDate,
  localTime,
  parseName,
  startOf,
} from "./Layout.ts";

const tag = gen.constantFrom(
  "motion",
  "pir",
  "normal",
  "a-1",
  "Bad",
  "x y",
  "",
);

propTest(
  "a file name reads back to its valid tags and start time",
  property(
    gen.array(tag, { minLength: 0, maxLength: 4 }),
    gen.int({ min: 0, max: 23 }),
    gen.int({ min: 0, max: 59 }),
    (tags, hours, minutes) => {
      const time = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:07`;
      const named = parseName(fileName(time, tags));
      const valid = tags.filter((t) => /^[a-z0-9-]+$/.test(t));

      expect(named?.time).toBe(time);
      expect(named?.offset).toBeUndefined();
      expect(named?.tags).toEqual(valid);
      expect(isContinuous(valid)).toBe(
        valid.length === 0 || valid.includes("normal"),
      );
    },
  ),
);

/** A moment's UTC offset as strftime's `%z` writes it, such as `+0100`. */
const offsetOf = (moment: number) => {
  const minutes = -new Date(moment).getTimezoneOffset();
  const size = Math.abs(minutes);

  return `${minutes < 0 ? "-" : "+"}${String(Math.floor(size / 60)).padStart(2, "0")}${String(size % 60).padStart(2, "0")}`;
};

// Two days either side of each of 2026's clock changes in the UK
const springStart = Date.UTC(2026, 2, 28);
const autumnStart = Date.UTC(2026, 9, 24);

propTest(
  "a recording's day folder and name read back as when it started, around the clocks changing",
  property(
    gen.constantFrom(springStart, autumnStart),
    gen.int({ min: 0, max: 48 * 12 }),
    (start, steps) => {
      const zone = process.env["TZ"];

      process.env["TZ"] = "Europe/London";

      try {
        const moment = start + steps * 5 * 60_000;
        const date = localDate(moment);

        // As ffmpeg names it, `%Y-%m-%d/%H-%M-%S%z.mp4`
        const name = `${localTime(moment).slice(11).replaceAll(":", "-")}${offsetOf(moment)}.mp4`;
        const named = parseName(name);

        expect(dayPattern.test(date)).toBe(true);
        expect(named).toBeDefined();
        expect(named === undefined ? NaN : startOf(date, named)).toBe(moment);
      } finally {
        if (zone === undefined) delete process.env["TZ"];
        else process.env["TZ"] = zone;
      }
    },
  ),
);
