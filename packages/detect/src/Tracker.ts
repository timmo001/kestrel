/**
 * Follows what the model finds on one camera from picture to picture, so a
 * person who walks up the drive is one event, not one a picture. A box
 * matches the track of its label it overlaps most. A track starts once it's
 * been seen in a few pictures and has moved out of where it was first seen,
 * so one picture's mistake and a parked car aren't reported, even as
 * someone walks in front of it. It ends once it's been missing for a
 * while, once it's sat still for a while or lasted its longest, such as a
 * car that's arrived and parked, or when the camera stops looking. Where
 * things sat still is remembered for a while, so a parked car the model
 * loses for a moment, or sees again the next time the camera looks, or one
 * that's ended, is measured from where it was, not started afresh.
 *
 * @module
 */
import type { Box, Label } from "./Protocol.ts";
import { iou, type Found } from "./Yolox.ts";

/** Pictures a track is seen in before it starts. */
const seenToStart = 3;

/** Pictures a started track can go missing before it ends, and one not started yet. */
const missedToEnd = 10;
const missedToDrop = 2;

/**
 * How long a started track lasts at most, in pictures at 5 a second, by
 * label: while it stays where it settled, and in all. A vehicle that's
 * parked ends after 10 seconds still, so it isn't reported for as long as
 * people moving round it, or rain at night, keep the camera looking.
 * Someone standing at the door is worth seeing for longer, so a person or
 * animal ends after 2 minutes still. Past 3 minutes for a vehicle and 5
 * for a person or animal it ends whatever it's doing, as a box that creeps
 * in rain, or someone busy on the drive, would otherwise keep it going for
 * as long as the camera looks.
 */
const lasts = {
  person: { still: 2 * 60 * 5, started: 5 * 60 * 5 },
  vehicle: { still: 10 * 5, started: 3 * 60 * 5 },
  animal: { still: 2 * 60 * 5, started: 5 * 60 * 5 },
} satisfies {
  readonly [Each in Label]: {
    readonly still: number;
    readonly started: number;
  };
};

/** How much a box overlaps a track's last box to be it. */
const sameAt = 0.3;

/** A track starting or ending. */
export interface TrackChange {
  readonly id: number;
  readonly label: Label;
  readonly box: Box;
  readonly score: number;
  readonly active: boolean;
}

interface Track {
  readonly id: number;
  readonly label: Label;
  /**
   * Where it was first seen, taken out to where it sat still before when
   * that holds it, such as a parked car first seen half hidden.
   */
  readonly first: Box;
  box: Box;
  score: number;
  seen: number;
  missed: number;
  started: boolean;
  /** Where a started track last settled, and for how many pictures it's stayed there. */
  settled: Box;
  still: number;
  /** Pictures since it started. */
  age: number;
}

/**
 * How much of a box has to lie outside where it was first seen to count as
 * moving. A parked car that someone walks in front of only shrinks inside
 * its own outline, and one whose edges jitter barely leaves it, while one
 * driving off, arriving or coming closer soon does. One going straight away
 * from the camera shrinks inside it too, so isn't reported until it turns.
 * At night, rain on the infrared picture pushed a parked car's box up to
 * 0.24 of the way out, and a small, distant one's to 0.37, while a car
 * driving off leaves its outline altogether.
 */
const outsideBy = 0.45;

/** How far round where it was first seen still counts as there: a share of its size, but never less than a share of the picture, as a small, distant box's edges shift that much. */
const slackBy = 0.1;
const slackAtLeast = 0.02;

/** How much a box overlaps where something sat still to be it again. */
const stillAt = 0.5;

/** How much of a new box has to lie inside where something sat still to be part of it, such as a parked car half hidden. */
const insideAt = 0.7;

/** How many places where things sat still each camera remembers. */
const stillKept = 50;

/**
 * How long a place is remembered after something was last seen sitting
 * there, in milliseconds. The camera only looks when something moves, so
 * this has to outlast a quiet night with a car parked outside.
 */
const stillFor = 12 * 60 * 60 * 1000;

/**
 * The largest share of the picture remembered as a place. Nothing arriving
 * inside a place moves out of it, so a huge one would hide every arrival.
 * A car close up on a drive fills about a third.
 */
const stillLargest = 0.4;

const area = (box: Box) =>
  Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);

const overlap = (a: Box, b: Box) =>
  area([
    Math.max(a[0], b[0]),
    Math.max(a[1], b[1]),
    Math.min(a[2], b[2]),
    Math.min(a[3], b[3]),
  ]);

/** How much of `box` lies inside `around`. */
const inside = (box: Box, around: Box) =>
  overlap(box, around) / Math.max(area(box), Number.EPSILON);

const union = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];

/**
 * Whether a box has moved away from where it was, such as where a track
 * was first seen, so a car parked on the drive or across the road isn't
 * reported each time someone walks past it, but one arriving or leaving
 * is.
 */
const movedFrom = (was: Box, box: Box) => {
  const slack = Math.max(
    Math.max(was[2] - was[0], was[3] - was[1]) * slackBy,
    slackAtLeast,
  );

  const around: Box = [
    was[0] - slack,
    was[1] - slack,
    was[2] + slack,
    was[3] + slack,
  ];

  return 1 - inside(box, around) > outsideBy;
};

/** A tracker for one camera, numbering tracks from `nextId`, with `now` in milliseconds. */
export const tracker = (nextId: () => number, now: () => number = Date.now) => {
  let tracks: Array<Track> = [];

  /** Where things sat still, newest last, and when each was last seen there. */
  let still: Array<{
    readonly label: Label;
    readonly box: Box;
    readonly at: number;
  }> = [];

  const remember = (label: Label, box: Box) => {
    if (area(box) > stillLargest) return;

    still = [
      ...still.filter(
        (each) => each.label !== label || iou(each.box, box) < stillAt,
      ),
      { label, box, at: now() },
    ].slice(-stillKept);
  };

  /**
   * Where a new find was first seen: taken out to where something of its
   * label sits still, before or now, when it's there again or mostly inside
   * it, such as part of a parked car the model finds as someone hides the
   * rest.
   */
  const firstOf = (found: Found) => {
    const places = [
      ...still,
      ...tracks
        .filter((track) => !track.started)
        .map((track) => ({
          label: track.label,
          box: track.first,
        })),
    ];

    const place = places.find(
      (each) =>
        each.label === found.label &&
        (iou(each.box, found.box) >= stillAt ||
          inside(found.box, each.box) >= insideAt),
    );

    return place === undefined ? found.box : union(place.box, found.box);
  };

  const ended = (track: Track): TrackChange => ({
    id: track.id,
    label: track.label,
    box: track.box,
    score: track.score,
    active: false,
  });

  return {
    /** Takes one picture's finds, and gives the tracks that started or ended. */
    update: (found: ReadonlyArray<Found>): Array<TrackChange> => {
      const changes: Array<TrackChange> = [];
      const matched = new Set<Track>();
      const since = now() - stillFor;

      still = still.filter((each) => each.at > since);

      // The surest finds pick first
      for (const each of found.toSorted((a, b) => b.score - a.score)) {
        let best: Track | undefined;
        let bestOverlap = sameAt;

        for (const track of tracks) {
          if (matched.has(track) || track.label !== each.label) continue;

          const overlap = iou(track.box, each.box);

          if (overlap >= bestOverlap) [best, bestOverlap] = [track, overlap];
        }

        if (best === undefined) {
          const track: Track = {
            id: nextId(),
            label: each.label,
            first: firstOf(each),
            box: each.box,
            score: each.score,
            seen: 1,
            missed: 0,
            started: false,
            settled: each.box,
            still: 0,
            age: 0,
          };

          tracks.push(track);
          matched.add(track);
          continue;
        }

        matched.add(best);
        best.box = each.box;
        best.score = Math.max(best.score, each.score);
        best.seen++;
        best.missed = 0;
      }

      const kept: Array<Track> = [];

      for (const track of tracks) {
        if (track.started) track.age++;

        if (!matched.has(track)) {
          track.missed++;
        } else if (track.started) {
          if (movedFrom(track.settled, track.box)) {
            track.settled = track.box;
            track.still = 0;
          } else {
            track.still++;
          }
        }

        if (
          !track.started &&
          track.seen >= seenToStart &&
          track.missed === 0 &&
          movedFrom(track.first, track.box)
        ) {
          track.started = true;
          track.settled = track.box;
          changes.push({ ...ended(track), active: true });
        }

        // Settled or lasted its longest, such as a car that's parked: it
        // ends, and where it is is remembered as still, so it isn't new
        // again until it moves off
        if (
          track.started &&
          (track.still >= lasts[track.label].still ||
            track.age >= lasts[track.label].started)
        ) {
          changes.push(ended(track));
          remember(track.label, union(track.settled, track.box));
          continue;
        }

        const gone =
          track.missed > (track.started ? missedToEnd : missedToDrop);

        if (!gone) {
          kept.push(track);
        } else if (track.started) {
          changes.push(ended(track));
        } else {
          // Missed for a moment, as a parked car can be. Only what was
          // seen: keeping where it was taken out to would grow the place
          remember(track.label, track.box);
        }
      }

      tracks = kept;

      return changes;
    },
    /** The tracks that have started and not ended, as they are now. */
    started: (): Array<TrackChange> =>
      tracks
        .filter((track) => track.started)
        .map((track) => ({ ...ended(track), active: true })),
    /**
     * Ends every track, such as when the camera stops looking, remembering
     * where each one is, so it isn't new when the camera looks again.
     */
    clear: (): Array<TrackChange> => {
      const changes = tracks.filter((track) => track.started).map(ended);

      for (const track of tracks) remember(track.label, track.box);

      tracks = [];

      return changes;
    },
  };
};
