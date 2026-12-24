/**
 * One camera's visits, for the parcel look: a second look at each person
 * close enough, at most every `lookEvery`, for something they're carrying,
 * the looks at everyone close since someone came close kept as one visit,
 * and the visit's end once nobody's been close for a while. A visit is one
 * since a person's track can break in two as they turn at the door.
 *
 * @module
 */
import * as Parcels from "./Parcels.ts";
import type { Box } from "./Protocol.ts";
import type { TrackChange } from "./Tracker.ts";

/** A parcel left: by the track and in the zone it was carried surest. */
export interface Delivered<Kept = unknown> {
  readonly id: number;
  readonly zone: string | null;
  readonly score: number;
  /** What the surest look gave to keep, if it gave any. */
  readonly kept: Kept | undefined;
}

/**
 * How sure the look is a person in this picture carries something, or none
 * when it can't say. It may hand over something to keep, which the visit
 * holds on to only while it's the surest look.
 */
export type Look<Kept = unknown> = (
  box: Box,
  keep: (kept: Kept) => void,
) => Promise<number | undefined>;

/** Follows one camera's visits, over its tracks and zones. */
export const visitWatcher = <Kept = unknown>(camera: {
  readonly tracks: { readonly started: () => ReadonlyArray<TrackChange> };
  readonly zones: { readonly current: (id: number) => string | null };
  /** Whether the camera has stopped being watched. */
  readonly stopped: () => boolean;
}) => {
  /** Each person's last parcel look and the tallest they've been, as a share of the picture, by their track's id. */
  const people = new Map<
    number,
    { readonly last: number; readonly tallest: number }
  >();

  /**
   * The parcel looks at everyone close since someone came close, in order:
   * each score, the zone and track it was of, when anyone was last close,
   * and whether any of them has gone out of sight walking away, rather than
   * close by, such as in through the door.
   */
  let visit: {
    readonly scores: Array<number>;
    readonly zones: Array<string | null>;
    readonly ids: Array<number>;
    close: number;
    walkedAway: boolean;
    /** What the surest look so far gave to keep. */
    kept: Kept | undefined;
  } | null = null;

  /**
   * The end of a visit: a parcel, if someone carried something up, left
   * without it and walked away, as anyone of the visit still in sight is.
   */
  const end = (): Delivered<Kept> | undefined => {
    const ending = visit;

    visit = null;

    if (ending === null) return undefined;

    const walkedAway =
      ending.walkedAway ||
      camera.tracks.started().some((track) => ending.ids.includes(track.id));

    const score = Parcels.delivered(ending.scores, walkedAway);

    if (score === undefined) return undefined;

    // Where it was carried surest, such as the door, not where they left by
    const surest = ending.scores.indexOf(Math.max(...ending.scores));

    return {
      id: ending.ids[surest] ?? 0,
      zone: ending.zones[surest] ?? null,
      score,
      kept: ending.kept,
    };
  };

  return {
    /** A track ending: whether its person walked away, and they're forgotten. */
    ended: (change: TrackChange) => {
      if (
        visit?.ids.includes(change.id) === true &&
        !Parcels.wentInClose(change.box)
      ) {
        visit.walkedAway = true;
      }

      people.delete(change.id);
    },
    /** The looks at everyone close at `now`, and the parcel if the visit ended. */
    look: async (
      now: number,
      look: Look<Kept>,
    ): Promise<Delivered<Kept> | undefined> => {
      let close = false;

      // The camera may stop looking while a look waits on its answer,
      // ending the tracks and the visit, which a late answer mustn't bring
      // back, so each track is checked again as it comes up and after
      const going = (id: number) =>
        camera.tracks.started().some((each) => each.id === id);

      for (const track of camera.tracks.started()) {
        if (track.label !== "person" || !going(track.id)) continue;

        const [, top, , bottom] = track.box;
        const height = bottom - top;
        const person = people.get(track.id);
        const tallest = Math.max(height, person?.tallest ?? 0);
        const last = person?.last ?? 0;

        people.set(track.id, { last, tallest });

        if (height < Parcels.closeEnough) continue;

        close = true;

        if (
          now - last < Parcels.lookEvery ||
          Parcels.cutOff(track.box, tallest)
        ) {
          continue;
        }

        let kept: Kept | undefined;

        const score = await look(track.box, (each) => {
          kept = each;
        });

        if (score === undefined || camera.stopped() || !going(track.id)) {
          continue;
        }

        visit ??= {
          scores: [],
          zones: [],
          ids: [],
          close: now,
          walkedAway: false,
          kept: undefined,
        };

        // The first of the surest, as the parcel's id and zone are taken
        if (score > Math.max(...visit.scores)) visit.kept = kept;

        visit.scores.push(score);
        visit.zones.push(camera.zones.current(track.id));
        visit.ids.push(track.id);
        people.set(track.id, { last: now, tallest });
      }

      if (visit === null) return undefined;

      if (close) {
        visit.close = now;

        return undefined;
      }

      return now - visit.close > Parcels.visitEnds ? end() : undefined;
    },
    /** Ends the visit, such as when the camera stops looking: the parcel left, if any. */
    end,
    /** Who it's following and the visit's tracks, for checks. */
    following: () => ({
      people: [...people.keys()],
      visit: visit === null ? null : [...visit.ids],
    }),
  };
};
