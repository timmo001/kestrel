/**
 * Property tests for the recordings layout: a file's name reads back to its
 * start time and valid tags, and whether it's continuous.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { fileName, filePattern, isContinuous } from "./Layout.ts";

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
      const match = filePattern.exec(fileName(time, tags));
      const valid = tags.filter((t) => /^[a-z0-9-]+$/.test(t));

      expect(match).not.toBeNull();
      expect(`${match?.[1]}:${match?.[2]}:${match?.[3]}`).toBe(time);
      expect(match?.[4]?.split("+") ?? []).toEqual(valid);
      expect(isContinuous(valid)).toBe(
        valid.length === 0 || valid.includes("normal"),
      );
    },
  ),
);
