/**
 * Which zone each of a camera's tracks is in as it moves, so someone who
 * walks up the drive to the door is reported at the door too, not only on
 * the drive where they were first found. A track moves into another zone
 * once its feet have stayed there for a few pictures, so feet on a zone's
 * edge don't flip it back and forth, and only into a zone it hasn't been
 * in yet, so it's reported once in each. One that leaves every zone keeps
 * the last. As it ends, it ends in each zone it was reported in, so
 * whatever counts what's in view sees as many ends as starts.
 *
 * @module
 */
import { zoneOf } from "./Areas.ts";
import type { Point, Zone } from "./Protocol.ts";

/** Pictures a track's feet stay in another zone before it moves there. */
const heldFor = 3;

interface Followed {
  /** Every zone it's been reported in, or none, in order, the one it's in now last. */
  readonly reported: Array<string | null>;
  /** The zone its feet are in now, while it isn't the track's own, and for how many pictures. */
  next: string | null;
  held: number;
}

/** Follows the zones of one camera's tracks, by their ids. */
export const zoneFollower = (zones: ReadonlyArray<Zone>) => {
  const followed = new Map<number, Followed>();

  return {
    /** A track starting, with its feet: the zone it's in. */
    start: (id: number, feet: Point) => {
      const zone = zoneOf(feet, zones);

      followed.set(id, { reported: [zone], next: null, held: 0 });

      return zone;
    },
    /** A started track's feet in this picture: the zone it's moved into, if it has. */
    move: (id: number, feet: Point): string | undefined => {
      const track = followed.get(id);

      if (track === undefined) return undefined;

      const zone = zoneOf(feet, zones);

      // A zone it's been in before isn't new, so a parked car whose feet
      // sit on the line between two zones isn't reported again each time
      // its box jitters across it, such as in rain at night
      if (zone === null || track.reported.includes(zone)) {
        track.next = null;
        track.held = 0;

        return undefined;
      }

      track.held = zone === track.next ? track.held + 1 : 1;
      track.next = zone;

      if (track.held < heldFor) return undefined;

      track.reported.push(zone);
      track.next = null;
      track.held = 0;

      return zone;
    },
    /** The zone a track is in now, as last reported. */
    current: (id: number) => followed.get(id)?.reported.at(-1) ?? null,
    /** A track ending: each zone it was reported in, the one it's in now last. */
    end: (id: number): ReadonlyArray<string | null> => {
      const reported = followed.get(id)?.reported ?? [null];

      followed.delete(id);

      return reported;
    },
  };
};
