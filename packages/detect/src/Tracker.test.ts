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

// A car across the road, its box's edges shifting as others hide it, as
// seen at the front door
const across: ReadonlyArray<Box> = [
  [0.59, 0.092, 0.704, 0.176],
  [0.571, 0.083, 0.704, 0.176],
  [0.6, 0.095, 0.7, 0.17],
  [0.575, 0.085, 0.706, 0.178],
];

test("a small, distant parked car isn't reported as its box shifts", () => {
  const tracks = numbered();

  const changes = Array.from({ length: 20 }, (_, at) =>
    tracks.update([car(across[at % across.length] ?? [0, 0, 0, 0])]),
  ).flat();

  expect(changes).toEqual([]);
});

test("a parked car the model loses for a while isn't new when it's found again", () => {
  const tracks = numbered();

  const parked = car([0.1, 0.5, 0.3, 0.7]);

  // Seen still, then lost for a few pictures, then the camera stops looking
  const seen = [
    ...Array.from({ length: 5 }, () => [parked]),
    ...Array.from({ length: 4 }, () => []),
    ...Array.from({ length: 5 }, () => [parked]),
  ].flatMap((found) => tracks.update(found));

  expect(seen).toEqual([]);
  expect(tracks.clear()).toEqual([]);

  // Next time it looks, the box has crept, though the car hasn't moved
  const changes = [0.11, 0.12, 0.13, 0.14].flatMap((left) =>
    tracks.update([car([left, 0.5, left + 0.2, 0.7])]),
  );

  expect(changes).toEqual([]);
});

test("a parked car that drives off is reported", () => {
  const tracks = numbered();

  for (let at = 0; at < 5; at++) tracks.update([car([0.1, 0.5, 0.3, 0.7])]);

  tracks.clear();

  const changes = [0.1, 0.15, 0.2, 0.25, 0.3].flatMap((left) =>
    tracks.update([car([left, 0.5, left + 0.2, 0.7])]),
  );

  expect(changes.map((change) => change.active)).toEqual([true]);
});

test("a parked car isn't reported as someone walks in front of it", () => {
  const tracks = numbered();

  // Whole, then its left and right halves hidden in turn, then whole again
  const boxes: ReadonlyArray<Box> = [
    ...Array.from({ length: 4 }, (): Box => [0.1, 0.5, 0.3, 0.7]),
    ...Array.from({ length: 3 }, (): Box => [0.2, 0.5, 0.3, 0.7]),
    ...Array.from({ length: 3 }, (): Box => [0.1, 0.5, 0.2, 0.7]),
    ...Array.from({ length: 4 }, (): Box => [0.1, 0.5, 0.3, 0.7]),
  ];

  expect(boxes.flatMap((box) => tracks.update([car(box)]))).toEqual([]);
});

test("a parked car isn't new when the model finds only a sliver of it", () => {
  const tracks = numbered();

  for (let at = 0; at < 4; at++) tracks.update([car([0.1, 0.5, 0.3, 0.7])]);

  // Too little of it to be the same box, then all of it as the person passes
  const changes = [
    ...Array.from({ length: 3 }, (): Box => [0.25, 0.5, 0.3, 0.7]),
    ...Array.from({ length: 4 }, (): Box => [0.1, 0.5, 0.3, 0.7]),
  ].flatMap((box) => tracks.update([car(box)]));

  expect(changes).toEqual([]);
});

test("short finds round a parked car don't grow its place over the drive", () => {
  const tracks = numbered();

  // Each seen for one picture: the car, then finds that are mostly inside
  // the last one and reach a little further
  const glimpses = Array.from({ length: 11 }, (_, at): Box => {
    const left = 0.1 + at * 0.05;

    return [left, 0.5, left + 0.2, 0.7];
  });

  expect(
    glimpses
      .flatMap((box) => [[car(box)], [], [], []])
      .flatMap((found) => tracks.update(found)),
  ).toEqual([]);

  // Another car then drives across where they were
  const changes = [0.1, 0.2, 0.3, 0.4, 0.5].flatMap((left) =>
    tracks.update([car([left, 0.5, left + 0.2, 0.7])]),
  );

  expect(changes.map((change) => change.active)).toEqual([true]);
});

/** A car is seen parked, then later first as only part of it and then whole. */
const seenAgain = (parked: Box, later: number) => {
  let id = 0;
  let time = 0;

  const tracks = tracker(
    () => ++id,
    () => time,
  );

  for (let at = 0; at < 4; at++) tracks.update([car(parked)]);

  tracks.clear();
  time += later;

  const [left, top, right, bottom] = parked;
  const part: Box = [right - (right - left) * 0.35, top, right, bottom];

  return [part, parked, parked].flatMap((box) => tracks.update([car(box)]));
};

const hours = 60 * 60 * 1000;

test("a place is remembered overnight, and forgotten after half a day", () => {
  const parked: Box = [0.1, 0.5, 0.3, 0.7];

  expect(seenAgain(parked, 11 * hours)).toEqual([]);
  expect(seenAgain(parked, 13 * hours)).toHaveLength(1);
});

test("a box filling half the picture isn't remembered as a place", () => {
  expect(seenAgain([0.1, 0.1, 0.8, 0.9], 0)).toHaveLength(1);
});

test("a car coming towards the camera is reported", () => {
  const tracks = numbered();

  // From 40% of the picture to 72%, as it comes up the drive
  const grows = Array.from({ length: 9 }, (_, at) => 0.1 + at * 0.02);

  const changes = grows.flatMap((grow) =>
    tracks.update([car([0.4 - grow, 0.4 - grow, 0.6 + grow, 0.6 + grow])]),
  );

  expect(changes.map((change) => change.active)).toEqual([true]);
});

test("a parked car isn't reported, however long it's seen", () => {
  const tracks = numbered();

  const changes = Array.from({ length: 20 }, () =>
    tracks.update([car([0.1, 0.5, 0.3, 0.7])]),
  ).flat();

  expect(changes).toEqual([]);
  expect(tracks.clear()).toEqual([]);
});

test("a car that arrives and parks ends once it's sat still, and isn't new while it stays", () => {
  const tracks = numbered();

  const arrives = [0.1, 0.2, 0.3, 0.4].flatMap((left) =>
    tracks.update([car([left, 0.5, left + 0.2, 0.7])]),
  );

  expect(arrives.map((change) => change.active)).toEqual([true]);

  // Parked, its box jittering, for a minute as the camera keeps looking
  const parked = Array.from({ length: 300 }, (_, at) =>
    tracks.update([car([0.4 + (at % 2) * 0.01, 0.5, 0.6, 0.7])]),
  ).flat();

  expect(parked.map((change) => [change.id, change.active])).toEqual([
    [1, false],
  ]);
});
