/** Checks that a track moves into a zone it walks into, and not one its feet only brush. */
import { expect, test } from "bun:test";
import type { Point, Zone } from "./Protocol.ts";
import { zoneFollower } from "./Zones.ts";

// The left half of the picture is the drive, the right the door
const zones: ReadonlyArray<Zone> = [
  {
    name: "Drive",
    area: [
      [0, 0],
      [0.5, 0],
      [0.5, 1],
      [0, 1],
    ],
  },
  {
    name: "Door",
    area: [
      [0.5, 0],
      [1, 0],
      [1, 1],
      [0.5, 1],
    ],
  },
];

const drive: Point = [0.3, 0.9];
const door: Point = [0.7, 0.9];

test("someone who walks up the drive to the door moves to the door, once", () => {
  const follower = zoneFollower(zones);

  expect(follower.start(1, drive)).toBe("Drive");

  const moves = [drive, door, door, door, door, door].map((feet) =>
    follower.move(1, feet),
  );

  expect(moves).toEqual([
    undefined,
    undefined,
    undefined,
    "Door",
    undefined,
    undefined,
  ]);
  expect(follower.end(1)).toEqual(["Drive", "Door"]);
});

test("feet on a zone's edge don't flip it back and forth", () => {
  const follower = zoneFollower(zones);

  follower.start(1, drive);

  const moves = [door, drive, door, door, drive, door].map((feet) =>
    follower.move(1, feet),
  );

  expect(moves.filter((zone) => zone !== undefined)).toEqual([]);
  expect(follower.end(1)).toEqual(["Drive"]);
});

test("a parked car on the line between two zones is reported in each once", () => {
  const follower = zoneFollower(zones);

  follower.start(1, door);

  // Its feet held on each side in turn, as its box jitters in rain at night
  const runs = [drive, door, drive, door, drive, door];

  const moves = runs.flatMap((feet) =>
    Array.from({ length: 4 }, () => follower.move(1, feet)),
  );

  expect(moves.filter((zone) => zone !== undefined)).toEqual(["Drive"]);
});
