/** Checks the parcel rule against the trial's visits: what was handed over, and what went back. */
import { expect, test } from "bun:test";
import { delivered } from "./Parcels.ts";

test("a packet handed over at the door is a parcel", () => {
  // The postie: small packet hidden walking up, held out at the door, then gone
  const looks = [0.23, 0.79, 0.92, 0.75, 0.72, 0.91, 0.76, 0.21, 0.97, 0.47];

  expect(delivered([...looks, 0.18, 0.25, 0.28])).toBe(0.91);
});

test("a box that goes back with its courier isn't", () => {
  const looks = [0.99, 1, 1, 1, 1, 0.33, 0.82, 0.93, 0.63];

  expect(delivered([...looks, 0.99, 1, 1, 0.99])).toBeUndefined();
});

test("someone who never carried anything isn't, nor someone barely seen", () => {
  expect(delivered([0, 0.02, 0.16, 0.1, 0.04, 0.07, 0.01])).toBeUndefined();
  expect(delivered([0.99, 0.99, 0.99, 0])).toBeUndefined();
});
