import { describe, expect, test } from "bun:test";
import { sourceTime } from "./source-clock.ts";

/** Just before midnight on this browser's clock. */
const evening = new Date("2026-12-23T23:30:00");

const later = (hours: number) =>
  new Date(evening.getTime() + hours * 3_600_000);

const nvr = (clock: string | null) => [{ source: "nvr", clock }];

describe("the time by the sources' clocks", () => {
  test("is the browser's where no source has given a clock", () => {
    const time = sourceTime();

    expect(time(nvr(null), evening)).toEqual(evening);
  });

  test("keeps to a source's clock while it's missing, and runs on with it", () => {
    const time = sourceTime();
    const ahead = new Date("2026-12-24T00:30:00");

    expect(time(nvr("2026-12-24T00:30:00"), evening)).toEqual(ahead);
    expect(time(nvr(null), evening)).toEqual(ahead);
    expect(time(nvr(null), later(24))).toEqual(
      new Date("2026-12-25T00:30:00"),
    );
  });

  test("follows a clock corrected backwards, and the sources' order", () => {
    const time = sourceTime();
    const other = { source: "other", clock: "2026-12-22T12:00:00" };

    time(nvr("2026-12-24T00:30:00"), evening);

    expect(time(nvr("2026-12-23T23:00:00"), evening)).toEqual(
      new Date("2026-12-23T23:00:00"),
    );
    expect(time([other, ...nvr(null)], evening)).toEqual(
      new Date("2026-12-22T12:00:00"),
    );
  });
});
