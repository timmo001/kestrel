/**
 * Property tests: snapping lands in a target when the second is in one, never
 * moves the wrong way toward a direction, and always lands on a target's
 * playable second when there are targets.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { snapToward, snapTo, type Snap } from "./timeline.ts";

const snaps = gen
  .array(gen.tuple(gen.int({ min: 0, max: 20 }), gen.int({ min: 1, max: 6 })), {
    minLength: 0,
    maxLength: 4,
  })
  .map((list): ReadonlyArray<Snap> =>
    list.map(([start, length]) => ({ start, end: start + length })),
  );

const second = gen.int({ min: 0, max: 26 });

propTest(
  "snapTo keeps a second that is inside a target",
  property(second, snaps, (at, targets) => {
    const inside = targets.some((one) => one.start <= at && at < one.end);

    if (inside) expect(snapTo(at, targets)).toBe(at);
  }),
);

propTest(
  "snapTo with no targets returns the second",
  property(second, (at) => {
    expect(snapTo(at, [])).toBe(at);
  }),
);

propTest(
  "snapTo lands inside some target when there are targets",
  property(second, snaps, (at, targets) => {
    if (targets.length === 0) return;

    const landed = snapTo(at, targets);

    expect(targets.some((one) => one.start <= landed && landed < one.end)).toBe(
      true,
    );
  }),
);

propTest(
  "snapToward start never lands after the second when a target is at or before it",
  property(second, snaps, (at, targets) => {
    if (!targets.some((one) => one.start <= at)) return;

    expect(snapToward(at, targets, "start")).toBeLessThanOrEqual(at);
  }),
);

propTest(
  "snapToward end never lands before the second when a target ends after it",
  property(second, snaps, (at, targets) => {
    if (!targets.some((one) => one.end > at)) return;

    expect(snapToward(at, targets, "end")).toBeGreaterThanOrEqual(at);
  }),
);
