/**
 * A camera and what it can do. A capability it doesn't have is `null` or
 * `false`, and the page leaves out what needs it.
 *
 * @module
 */
import { Effect, Schema } from "effect";
import { CameraControls } from "./Controls.ts";
import { CameraId, SourceId } from "./Ids.ts";

/** A camera's live streams, by their go2rtc names: the full one and the small sub stream. */
export const LiveStreams = Schema.Struct({
  main: Schema.String,
  sub: Schema.NullOr(Schema.String),
  /**
   * The small stream for players that only take what they can decode, such as
   * a smart display: a copy of `sub`'s video, marked at the H.264 level it
   * really needs. Left out until the server has seen that `sub` is H.264.
   */
  small: Schema.optionalKey(Schema.String),
  /** The width over height to draw a squeezed sub stream at; `null` for its own shape. */
  subRatio: Schema.NullOr(Schema.Number),
  /** Whether they carry the camera's sound. */
  sound: Schema.Boolean,
  /**
   * Whether they take seconds to start, as a stream looked up afresh each
   * time does, so the page starts them a few at a time, in order.
   */
  slowStart: Schema.Boolean,
});

export interface LiveStreams extends Schema.Schema.Type<typeof LiveStreams> {}

/** One of a camera's pictures, for a camera with more than one, such as a second lens. */
export const CameraView = Schema.Struct({
  /** Its key, such as `telephoto`; the first view's is `main`. */
  key: Schema.String,
  /** Its name, such as `Telephoto`. */
  name: Schema.String,
  live: LiveStreams,
  /** Whether the camera's lens zoom changes this picture. */
  zoom: Schema.Boolean,
});

export interface CameraView extends Schema.Schema.Type<typeof CameraView> {}

export const Camera = Schema.Struct({
  id: CameraId,
  source: SourceId,
  /** Its source's name for it, such as `Channel 3`. */
  name: Schema.String,
  /** The name you gave it, such as `Front door`; `null` until you name it. */
  label: Schema.NullOr(Schema.String),
  /** A recorder's channel number, for "Ch 3"; `null` for a camera that isn't one. */
  channel: Schema.NullOr(Schema.Number),
  /** Whether it has a picture now; `null` when its source can't tell. */
  signal: Schema.NullOr(Schema.Boolean),
  /**
   * Whether it's on. One you've turned off in Settings is still listed, with
   * its recordings, but has no live video or still.
   */
  enabled: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
  ),
  live: Schema.NullOr(LiveStreams),
  /** Its pictures, the main one first, for a camera with more than one; else empty. */
  views: Schema.Array(CameraView),
  controls: CameraControls,
  /**
   * Whether it says what it's busy with, at
   * `/api/cameras/:source/:camera/status`. A server from before that leaves
   * it out.
   */
  status: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
  /** Whether it has a still picture, at `/api/cameras/:source/:camera/still`, for a camera with no video. */
  still: Schema.Boolean,
  /**
   * How often it sends a new still by itself, in seconds, so asking that
   * often is no more work for it; `null` for one that's asked each time. A
   * server from before that leaves it out.
   */
  stillEvery: Schema.NullOr(Schema.Number.check(Schema.isGreaterThan(0))).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  recordings: Schema.Boolean,
  events: Schema.Boolean,
});

export interface Camera extends Schema.Schema.Type<typeof Camera> {}
