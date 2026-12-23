/** What each quality plays a tile's clip from, at a speed and with its recorder shared. */
import { describe, expect, test } from "bun:test";
import { viewFor, type ClipSource, type Quality } from "./quality.ts";
import type { View } from "./recording-player.ts";

const own: ClipSource = { remote: false, sub: false, sharing: 0 };

/** Alone on a recorder that sends the sub stream. */
const alone: ClipSource = { remote: true, sub: true, sharing: 1 };

const shared: ClipSource = { remote: true, sub: true, sharing: 2 };

/** Two on a source that only ever sends the main stream. */
const sharedMain: ClipSource = { remote: true, sub: false, sharing: 2 };

const main: View = { stream: "main", speedUp: 1 };
const sub: View = { stream: "sub", speedUp: 1 };

const keys = (every: number, speedUp = 1): View => ({
  stream: "main",
  speedUp,
  every,
});

const rows: ReadonlyArray<readonly [Quality, number, ClipSource, View]> = [
  // Kestrel's own files don't count towards a recorder being over
  ["automatic", 8, own, main],
  ["clear", 8, own, main],
  ["fluent", 2, own, main],
  ["fluent", 4, own, keys(1)],
  ["fluent", 8, own, keys(1)],
  // One camera alone is never over
  ["automatic", 16, alone, main],
  ["clear", 16, alone, main],
  // Over past 14 in all, not at it
  ["automatic", 7, shared, main],
  ["automatic", 8, shared, sub],
  ["clear", 8, shared, keys(1)],
  ["automatic", 8, sharedMain, main],
  // Fluent takes the sub stream wherever it can be sent
  ["fluent", 1, alone, sub],
  ["fluent", 8, sharedMain, keys(1)],
  // Past what the browser plays, key frames whatever's picked
  ["automatic", 32, own, keys(1, 2)],
  ["clear", 32, shared, keys(2, 2)],
  ["fluent", 32, own, keys(2, 2)],
  ["fluent", 32, alone, { stream: "sub", speedUp: 2 }],
];

describe("viewFor", () => {
  test.each(rows)("%s at %d times of %o", (quality, speed, clip, view) => {
    expect(viewFor(quality, speed, clip)).toEqual(view);
  });
});
