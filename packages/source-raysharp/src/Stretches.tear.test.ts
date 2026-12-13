/**
 * Property tests: the stretches picked for a range stay inside the range and
 * their files, in order, never end where another file starts, and leave out
 * no footage but the second at a join.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import type { ChannelRecording } from "@timmo001/kestrel-protocol-raysharp";
import { expect } from "bun:test";
import { fromSeconds, stretches, toSeconds } from "./Stretches.ts";

/** Seconds are counted from just before a year's end, so files cross midnight and the new year. */
const base = toSeconds("2026-12-31T23:59:40");

const recording = (begin: number, end: number): ChannelRecording => ({
  channel: 1,
  begin: fromSeconds(base + begin),
  end: fromSeconds(base + end),
  reasons: ["normal"],
  bytes: null,
});

/** Files laid one after another, each after a gap of 0 (straight on) to 2 seconds. */
const chain = gen
  .array(gen.tuple(gen.int({ min: 0, max: 2 }), gen.int({ min: 1, max: 6 })), {
    minLength: 0,
    maxLength: 5,
  })
  .map((steps) => {
    let at = 0;

    return steps.map(([gap, length]) => {
      const begin = at + gap;

      at = begin + length;

      return { begin, end: at };
    });
  });

/** Files that may overlap or nest. */
const loose = gen.array(
  gen
    .tuple(gen.int({ min: 0, max: 15 }), gen.int({ min: 1, max: 8 }))
    .map(([begin, length]) => ({ begin, end: begin + length })),
  { minLength: 0, maxLength: 4 },
);

const range = gen
  .tuple(gen.int({ min: 0, max: 30 }), gen.int({ min: 0, max: 30 }))
  .map(([a, b]) => ({ from: Math.min(a, b), to: Math.max(a, b) }));

const shuffled = <T>(items: ReadonlyArray<T>, order: ReadonlyArray<number>) =>
  items
    .map((item, index) => ({ item, key: order[index % order.length] ?? 0 }))
    .toSorted((a, b) => a.key - b.key)
    .map((each) => each.item);

const order = gen.array(gen.int({ min: 0, max: 9 }), {
  minLength: 1,
  maxLength: 5,
});

propTest(
  "every stretch is inside its file and the range, and they run in order",
  property(loose, range, order, (files, { from, to }, keys) => {
    const found = stretches(
      shuffled(
        files.map((each) => recording(each.begin, each.end)),
        keys,
      ),
      fromSeconds(base + from),
      fromSeconds(base + to),
    ).map((each) => ({
      begin: toSeconds(each.begin) - base,
      end: toSeconds(each.end) - base,
    }));

    for (const each of found) {
      expect(each.begin).toBeLessThan(each.end);
      expect(each.begin).toBeGreaterThanOrEqual(from);
      expect(each.end).toBeLessThanOrEqual(to);
      expect(
        files.some((file) => file.begin <= each.begin && each.end <= file.end),
      ).toBe(true);
    }

    for (let index = 1; index < found.length; index++) {
      expect(found[index - 1]?.begin ?? 0).toBeLessThanOrEqual(
        found[index]?.begin ?? 0,
      );
    }
  }),
);

propTest(
  "no stretch ends where another file starts, and only the second at a join is left out",
  property(chain, range, order, (files, { from, to }, keys) => {
    const found = stretches(
      shuffled(
        files.map((each) => recording(each.begin, each.end)),
        keys,
      ),
      fromSeconds(base + from),
      fromSeconds(base + to),
    ).map((each) => ({
      begin: toSeconds(each.begin) - base,
      end: toSeconds(each.end) - base,
    }));

    for (const each of found) {
      const own = files.find(
        (file) => file.begin <= each.begin && each.end <= file.end,
      );

      expect(
        files.some((file) => file !== own && file.begin === each.end),
      ).toBe(false);
    }

    for (let second = from; second < to; second++) {
      const file = files.find(
        (each) => each.begin <= second && second + 1 <= each.end,
      );

      if (file === undefined) continue;

      const join =
        second + 1 === file.end &&
        files.some((each) => each.begin === file.end);

      const covered = found.some(
        (each) => each.begin <= second && second + 1 <= each.end,
      );

      expect(covered || join).toBe(true);
    }
  }),
);
