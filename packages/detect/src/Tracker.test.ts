/** Checks that a tracker reports what arrives once, and not what stays parked. */
import { expect, test } from "bun:test";
import type { Box } from "./Protocol.ts";
import { tracker } from "./Tracker.ts";
import type { Found } from "./Yolox.ts";

const car = (box: Box): Found => ({ label: "vehicle", score: 0.9, box });

const numbered = () => {
  let id = 0;

  return tracker(() => ++id);
};

test("a car that drives in starts once and ends when it's gone", () => {
  const tracks = numbered();

  const changes = [0.1, 0.2, 0.3, 0.4].flatMap((left) =>
    tracks.update([car([left, 0.5, left + 0.2, 0.7])]),
  );

  expect(changes.map((change) => change.active)).toEqual([true]);

  const after = Array.from({ length: 11 }, () => tracks.update([])).flat();

  expect(after.map((change) => [change.id, change.active])).toEqual([
    [1, false],
  ]);
});

test("a parked car isn't reported, however long it's seen", () => {
  const tracks = numbered();

  const changes = Array.from({ length: 20 }, () =>
    tracks.update([car([0.1, 0.5, 0.3, 0.7])]),
  ).flat();

  expect(changes).toEqual([]);
  expect(tracks.clear()).toEqual([]);
});
