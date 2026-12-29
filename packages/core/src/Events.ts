/**
 * Events a source reports, such as motion on a camera, as the server
 * received them.
 *
 * @module
 */
import { Schema } from "effect";
import { CameraId, SourceId } from "./Ids.ts";
import { LocalTime } from "./Times.ts";

/** What happened. */
export const EventKind = Schema.Literals([
  "motion",
  "PIR",
  "person",
  "vehicle",
  "animal",
  /**
   * Something handed over or left, seen once: by Kestrel's detector as
   * whoever brought it leaves, or by a camera that spots packages.
   */
  "parcel",
  /** A press of a doorbell's button, seen once. */
  "doorbell",
  "video loss",
  "alarm input",
  "disk alarm",
  "recording status",
  "disk status",
  "other",
]);

export type EventKind = typeof EventKind.Type;

/**
 * An event, with the camera it's about where there is one, the source's own
 * time for it where it gave one, and when the server received it, in UTC.
 */
export const CameraEvent = Schema.Struct({
  source: SourceId,
  camera: Schema.NullOr(CameraId),
  kind: EventKind,
  /** Whether it started or ended; `null` for one that's neither. */
  active: Schema.NullOr(Schema.Boolean),
  time: Schema.NullOr(LocalTime),
  receivedAt: Schema.String,
  /** `kestrel` for what Kestrel's own detector found, rather than the source. */
  by: Schema.optionalKey(Schema.Literal("kestrel")),
  /** The zone it was in, for what Kestrel's detector found in one. */
  zone: Schema.optionalKey(Schema.String),
  /** How sure the detector was, from 0 to 1. */
  score: Schema.optionalKey(Schema.Number),
  /**
   * The detector's number for what it followed: the same on its start, on
   * each zone it moves into and on its end in each of them, so two of the
   * same kind at once stay apart. It starts again from 1 when the detector
   * does.
   */
  track: Schema.optionalKey(Schema.Number),
});

export interface CameraEvent extends Schema.Schema.Type<typeof CameraEvent> {}

/** A find that search by description matched against the words asked. */
export const FoundMatch = Schema.Struct({
  /** Its picture is at `/api/events/pictures/<id>`. */
  id: Schema.String,
  camera: CameraId,
  kind: Schema.Literals(["person", "vehicle", "animal", "parcel"]),
  zone: Schema.NullOr(Schema.String),
  /** When its picture was taken, as an ISO time. */
  time: Schema.String,
  /** How close its picture is to the words, higher being closer. */
  score: Schema.Number,
});

export interface FoundMatch extends Schema.Schema.Type<typeof FoundMatch> {}
