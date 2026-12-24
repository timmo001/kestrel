/**
 * A visit keeps what its surest look gave, which search shows for a parcel.
 */
import { expect, test } from "bun:test";
import { visitWatcher } from "./Visits.ts";

test("a parcel comes with what its surest look gave to keep", async () => {
  let id = 1;

  const visits = visitWatcher<string>({
    tracks: {
      started: () => [
        {
          id,
          label: "person",
          box: [0.4, 0.2, 0.6, 0.8],
          score: 0.9,
          active: true,
        },
      ],
    },
    zones: { current: () => "Door" },
    stopped: () => false,
  });

  const scores = [0.6, 0.8, 0.95, 0.9, 0.1, 0.1, 0.1, 0.1];

  for (const [at, score] of scores.entries()) {
    id = at + 1;

    await visits.look((at + 1) * 1000, async (_box, keep) => {
      keep(`look ${id}`);

      return score;
    });
  }

  expect(visits.end()).toMatchObject({ id: 3, kept: "look 3" });
});
