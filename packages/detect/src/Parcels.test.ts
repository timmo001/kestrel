/** Checks the parcel rule against the trial's visits: what was handed over, and what went back. */
import { expect, test } from "bun:test";
import { delivered, wentInClose } from "./Parcels.ts";

test("someone who goes in under the camera didn't walk away", () => {
  // Last boxes of two people carrying shopping in, out of the bottom of the picture
  expect(wentInClose([0, 0.73, 0.36, 1])).toBe(true);
  expect(wentInClose([0.02, 0.66, 0.4, 1])).toBe(true);
  // The postie walking off up the drive after a delivery
  expect(wentInClose([0.34, 0.08, 0.38, 0.19])).toBe(false);
});

test("a packet handed over at the door is a parcel", () => {
  // The postie: small packet hidden walking up, held out at the door, then gone
  const looks = [0.23, 0.79, 0.92, 0.75, 0.72, 0.91, 0.76, 0.21, 0.97, 0.47];

  expect(delivered([...looks, 0.18, 0.25, 0.28], true)).toBe(0.91);
});

test("a box that goes back with its courier isn't", () => {
  const looks = [0.99, 1, 1, 1, 1, 0.33, 0.82, 0.93, 0.63];

  expect(delivered([...looks, 0.99, 1, 1, 0.99], true)).toBeUndefined();
});

test("someone who never carried anything isn't, nor someone barely seen", () => {
  expect(
    delivered([0, 0.02, 0.16, 0.1, 0.04, 0.07, 0.01], true),
  ).toBeUndefined();
  expect(delivered([0.99, 0.99, 0.99, 0], true)).toBeUndefined();
});

test("a bag carried in through the door isn't", () => {
  // Two people from a car, one with a bag and a box, both gone indoors
  const looks = [0.3, 0.61, 0.99, 0.88, 0.89, 0.97, 1, 0.84, 0.02, 0.64];

  expect(
    delivered([...looks, 0.69, 0.04, 0, 0.1, 0.02, 0.04, 0.21], false),
  ).toBeUndefined();
});
