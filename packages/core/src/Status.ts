/**
 * What a camera is busy with, for one that says, such as how far along it is
 * and how long is left: a list of values, each of a kind the page, the
 * command and Home Assistant know how to show, whatever the camera is.
 *
 * @module
 */
import { Schema } from "effect";

/** What a camera is doing. Nothing's worth showing for one that's idle. */
export const Activity = Schema.Literals([
  "idle",
  "preparing",
  "running",
  "paused",
  "finished",
  "failed",
]);

export type Activity = typeof Activity.Type;

/** What tells one of a camera's values from its others, and stays the same. */
const named = {
  /** Such as `time_left`. */
  key: Schema.String,
  /** For people, such as `Time left`. */
  name: Schema.String,
};

/**
 * One value, `null` while it has none, so a camera always lists the same
 * ones: what it's doing, a percentage, a length of time in seconds, or
 * words, which read on from its name, such as `3 of 8` for `Step`.
 */
export const StatusValue = Schema.Union([
  Schema.Struct({
    ...named,
    kind: Schema.tag("state"),
    value: Schema.NullOr(Activity),
  }),
  Schema.Struct({
    ...named,
    kind: Schema.tag("percent"),
    value: Schema.NullOr(
      Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    ),
  }),
  Schema.Struct({
    ...named,
    kind: Schema.tag("duration"),
    value: Schema.NullOr(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  Schema.Struct({
    ...named,
    kind: Schema.tag("text"),
    value: Schema.NullOr(Schema.String),
  }),
]);

export type StatusValue = typeof StatusValue.Type;

/** A camera's values now, the most telling first. */
export const CameraStatus = Schema.Struct({
  values: Schema.Array(StatusValue),
});

export interface CameraStatus extends Schema.Schema.Type<typeof CameraStatus> {}
