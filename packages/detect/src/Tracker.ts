/**
 * Follows what the model finds on one camera from picture to picture, so a
 * person who walks up the drive is one event, not one a picture. A box
 * matches the track of its label it overlaps most. A track starts once it's
 * been seen in a few pictures and has moved, so one picture's mistake and a
 * parked car aren't reported, and ends once it's been missing for a while,
 * or when the camera stops looking.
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
  /** Where it was first seen. */
  readonly first: Box;
  box: Box;
  score: number;
  seen: number;
  missed: number;
  started: boolean;
}

/** How far a box's middle moves, as a share of its size, or how much it grows or shrinks, to count as moving. */
const movedBy = 0.1;
const resizedBy = 1.3;

const middle = (box: Box): readonly [number, number] => [
  (box[0] + box[2]) / 2,
  (box[1] + box[3]) / 2,
];

const area = (box: Box) => (box[2] - box[0]) * (box[3] - box[1]);

/**
 * Whether a track has moved since it was first seen, so a car parked on
 * the drive isn't reported each time someone walks past it, but one
 * arriving or leaving is.
 */
const hasMoved = (track: Track) => {
  const [x1, y1] = middle(track.first);
  const [x2, y2] = middle(track.box);

  const reach = Math.max(
    track.first[2] - track.first[0],
    track.first[3] - track.first[1],
  );

  const growth = area(track.box) / Math.max(area(track.first), Number.EPSILON);

  return (
    Math.hypot(x2 - x1, y2 - y1) > reach * movedBy ||
    growth > resizedBy ||
    growth < 1 / resizedBy
  );
};

/** A tracker for one camera, numbering tracks from `nextId`. */
export const tracker = (nextId: () => number) => {
  let tracks: Array<Track> = [];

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
            first: each.box,
            box: each.box,
            score: each.score,
            seen: 1,
            missed: 0,
            started: false,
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
        if (!matched.has(track)) track.missed++;

        if (
          !track.started &&
          track.seen >= seenToStart &&
          track.missed === 0 &&
          hasMoved(track)
        ) {
          track.started = true;
          changes.push({ ...ended(track), active: true });
        }

        const gone =
          track.missed > (track.started ? missedToEnd : missedToDrop);

        if (!gone) {
          kept.push(track);
        } else if (track.started) {
          changes.push(ended(track));
        }
      }

      tracks = kept;

      return changes;
    },
    /** Ends every track, such as when the camera stops looking. */
    clear: (): Array<TrackChange> => {
      const changes = tracks.filter((track) => track.started).map(ended);

      tracks = [];

      return changes;
    },
  };
};
