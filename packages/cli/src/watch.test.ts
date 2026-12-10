/** Checks `watch` reads a camera as detected or clear from what's active, as a track starts and ends in each zone and when it reconnects. */
import type { CameraEvent } from "@timmo001/kestrel-core";
import { expect, test } from "bun:test";
import { watcher, type Change } from "./watch.ts";

const camera = "front/1";

const event = (
  active: boolean,
  track: number,
  zone: string | undefined,
  kind: CameraEvent["kind"] = "person",
): CameraEvent => ({
  source: "front",
  camera,
  kind,
  active,
  time: null,
  receivedAt: "2026-12-10T10:00:00Z",
  by: "kestrel",
  track,
  ...(zone !== undefined && { zone }),
});

const states = (changes: ReadonlyArray<Change>) =>
  changes.flatMap((each) => (each.type === "state" ? [each.state] : []));

const drive = {
  cameras: [camera],
  kinds: ["person" as const],
  zones: ["Drive"],
};

test("a track walking on to another zone keeps the first until its end in that zone", () => {
  const watch = watcher(drive);

  expect(states(watch.event(event(true, 1, "Drive")))).toEqual(["detected"]);
  expect(states(watch.event(event(true, 1, "Door")))).toEqual([]);
  expect(states(watch.event(event(false, 1, "Door")))).toEqual([]);
  expect(states(watch.event(event(false, 1, "Drive")))).toEqual(["clear"]);
});

test("a camera stays detected until the last track ends, and other kinds and zones are left out", () => {
  const watch = watcher(drive);

  expect(watch.event(event(true, 1, "Road"))).toEqual([]);
  expect(watch.event(event(true, 2, "Drive", "vehicle"))).toEqual([]);
  expect(states(watch.event(event(true, 3, "Drive")))).toEqual(["detected"]);
  expect(states(watch.event(event(true, 4, "Drive")))).toEqual([]);
  expect(states(watch.event(event(false, 3, "Drive")))).toEqual([]);
  expect(states(watch.event(event(false, 4, "Drive")))).toEqual(["clear"]);
});

test("replacing what's active clears a camera whose track ended while it was away", () => {
  const watch = watcher(drive);

  watch.event(event(true, 1, "Drive"));

  expect(states(watch.replace([]))).toEqual(["clear"]);
  expect(states(watch.replace([event(true, 1, "Drive")]))).toEqual([
    "detected",
  ]);
  expect(states(watch.replace([event(true, 1, "Drive")]))).toEqual([]);
});
