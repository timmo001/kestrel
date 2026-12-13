/**
 * Property tests: sightings pair starts and ends per camera and kind in any
 * order, and event spans come out sorted, disjoint and covering every event.
 *
 * @module
 */
import type { Recording } from "@timmo001/kestrel-core";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import {
  eventSpans,
  nextSpan,
  previousSpan,
  sightingsOf,
  spanAt,
  type Span,
  type Track,
} from "./moments.ts";
import { toSeconds } from "./recording-player.ts";

const stamp = (second: number) =>
  new Date(Date.UTC(2026, 10, 11, 0, 0, second)).toISOString().slice(0, 19);

const event = gen.record({
  camera: gen.constantFrom("swann/1", "swann/2"),
  kind: gen.constantFrom("motion", "person"),
  active: gen.constantFrom(true, false, null),
  time: gen.int({ min: 0, max: 20 }).map(stamp),
});

propTest(
  "sightingsOf is sorted, forward in time, and one per start or point event",
  property(gen.array(event, { minLength: 0, maxLength: 8 }), (events) => {
    const found = sightingsOf(events, 6, 2);

    for (const [index, one] of found.entries()) {
      expect(one.end).toBeGreaterThan(one.start);

      const before = found[index - 1];

      if (before !== undefined) {
        expect(one.start).toBeGreaterThanOrEqual(before.start);
      }
    }

    const points = events.filter((each) => each.active === null).length;
    const starts = events.filter((each) => each.active === true).length;

    expect(found.length).toBeGreaterThanOrEqual(points);
    expect(found.length).toBeLessThanOrEqual(points + starts);
  }),
);

propTest(
  "sightingsOf pairs an ordered start and end of one camera into one sighting",
  property(
    gen.int({ min: 0, max: 20 }),
    gen.int({ min: 0, max: 5 }),
    (start, length) => {
      const found = sightingsOf(
        [
          {
            camera: "swann/1",
            kind: "motion",
            active: true,
            time: stamp(start),
          },
          {
            camera: "swann/1",
            kind: "motion",
            active: false,
            time: stamp(start + length),
          },
        ],
        100,
        2,
      );

      expect(found).toEqual([
        {
          camera: "swann/1",
          kind: "motion",
          start: toSeconds(stamp(start)),
          end: toSeconds(stamp(start)) + Math.max(length, 1),
        },
      ]);
    },
  ),
);

const recording = (
  begin: number,
  length: number,
  event: boolean,
): Recording => ({
  camera: "swann/1",
  begin: stamp(begin),
  end: stamp(begin + length),
  reasons: event ? ["motion"] : ["normal"],
  bytes: null,
});

const tracks = gen
  .array(
    gen.array(
      gen.tuple(
        gen.int({ min: 0, max: 20 }),
        gen.int({ min: 1, max: 6 }),
        gen.bool(),
      ),
      { minLength: 0, maxLength: 3 },
    ),
    { minLength: 1, maxLength: 2 },
  )
  .map((lists): ReadonlyArray<Track> =>
    lists.map((list, index) => ({
      camera: `swann/${index + 1}`,
      recordings: list
        .map(([begin, length, motion]) => recording(begin, length, motion))
        .toSorted((a, b) => toSeconds(a.begin) - toSeconds(b.begin)),
    })),
  );

const seenSpans = gen
  .array(gen.tuple(gen.int({ min: 0, max: 20 }), gen.int({ min: 1, max: 4 })), {
    minLength: 0,
    maxLength: 2,
  })
  .map((list): ReadonlyArray<Span> =>
    list.map(([begin, length]) => ({
      start: toSeconds(stamp(begin)),
      end: toSeconds(stamp(begin + length)),
    })),
  );

propTest(
  "eventSpans are sorted, disjoint, and cover every event recording",
  property(tracks, seenSpans, (list, seen) => {
    const spans = eventSpans(list, seen, 3, 2);

    for (const [index, one] of spans.entries()) {
      expect(one.end).toBeGreaterThan(one.start);

      const before = spans[index - 1];

      if (before !== undefined) expect(one.start).toBeGreaterThan(before.end);
    }

    for (const track of list) {
      for (const each of track.recordings) {
        if (!each.reasons.includes("motion")) continue;

        const start = toSeconds(each.begin);

        expect(spanAt(spans, start)).toBeDefined();
        expect(spanAt(spans, toSeconds(each.end) - 1)).toBeDefined();
      }
    }
  }),
);

propTest(
  "nextSpan and previousSpan move the right way",
  property(tracks, gen.int({ min: 0, max: 30 }), (list, offset) => {
    const spans = eventSpans(list, [], 3, 2);
    const at = toSeconds(stamp(offset));
    const next = nextSpan(spans, at);
    const previous = previousSpan(spans, at);

    if (next !== undefined) expect(next.start).toBeGreaterThan(at);

    if (previous !== undefined) expect(previous.start).toBeLessThan(at - 3);
  }),
);
