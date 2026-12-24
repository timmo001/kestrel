/**
 * The best look at each track while it's followed, for search: the one with
 * the largest, surest box, counting a box the picture's edge cuts off for far
 * less than a whole one.
 *
 * @module
 */
import type { Box } from "./Protocol.ts";

/** How close to the picture's edge a box is taken to be cut off by it. */
const edge = 0.02;

/** What a cut off box counts for beside a whole one. */
const cutOffWorth = 0.25;

const worth = ({ box: [left, top, right, bottom], score }: Shot) =>
  (right - left) *
  (bottom - top) *
  score *
  (left <= edge || top <= edge || right >= 1 - edge || bottom >= 1 - edge
    ? cutOffWorth
    : 1);

/** A look at a track: where it was in a picture, and how sure the model was. */
export interface Shot {
  readonly box: Box;
  readonly score: number;
}

/** Keeps one camera's best look at each track, by the track's id. */
export const bestFrames = <S extends Shot>() => {
  const best = new Map<number, S>();

  return {
    see: (id: number, shot: S) => {
      const held = best.get(id);

      if (held === undefined || worth(shot) > worth(held)) best.set(id, shot);
    },
    /** The best look at a track, which is then forgotten. */
    take: (id: number) => {
      const held = best.get(id);

      best.delete(id);

      return held;
    },
    clear: () => best.clear(),
  };
};
