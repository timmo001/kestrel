/**
 * Property test: a clip's start read from its name is the time in it, for any
 * camera name and folder, across month and year ends.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { clipStart } from "./Uploads.ts";

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

const time = gen
  .tuple(
    gen.int({ min: 1990, max: 2100 }),
    gen.constantFrom(1, 2, 11, 12),
    gen.constantFrom(1, 28, 29, 30, 31),
    gen.constantFrom(0, 12, 23),
    gen.constantFrom(0, 59),
    gen.constantFrom(0, 59),
  )
  .filter(
    ([year, month, day]) =>
      !Number.isNaN(
        Date.parse(`${year}-${pad(month)}-${pad(day)}T00:00:00Z`),
      ) && new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day,
  );

const camera = gen
  .array(gen.constantFrom(..."aZ 09-".split("")), {
    minLength: 0,
    maxLength: 6,
  })
  .map((each) => each.join(""));

propTest(
  "a clip named with its time starts at that time",
  property(
    camera,
    gen.int({ min: 0, max: 99 }),
    time,
    gen.bool(),
    gen.constantFrom("mp4", "MP4"),
    gen.constantFrom("", "/kestrel/", "/a.mp4/b/"),
    (
      name,
      channel,
      [year, month, day, hour, minute, second],
      split,
      ext,
      dir,
    ) => {
      const date = `${pad(year, 4)}${pad(month)}${pad(day)}`;
      const clock = `${pad(hour)}${pad(minute)}${pad(second)}`;

      expect(
        clipStart(
          `${dir}${name}_${pad(channel)}_${date}${split ? "_" : ""}${clock}.${ext}`,
        ),
      ).toBe(
        `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`,
      );
    },
  ),
);
