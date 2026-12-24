/**
 * What the detector reads and writes: a JSON object a line on stdin from the
 * server, and one a line on stdout back. It knows nothing of sources, only
 * cameras by id and the stream addresses to read them from.
 *
 * @module
 */

/** A point on a picture, as fractions of its width and height from the top left. */
export type Point = readonly [number, number];

/** An area of a picture: three points or more, joined in order. */
export type Area = ReadonlyArray<Point>;

/** What the detector reports. */
export type Label = "person" | "vehicle" | "animal";

/** A box on a picture as fractions: left, top, right, bottom. */
export type Box = readonly [number, number, number, number];

/** A named area, such as Drive or Door. */
export interface Zone {
  readonly name: string;
  readonly area: Area;
}

/** One camera to watch. */
export interface WatchedCamera {
  readonly camera: string;
  /** The stream to read, such as go2rtc's RTSP address on this machine. */
  readonly stream: string;
  /** What to report, with `parcel` for a second look at each person who comes close. */
  readonly labels: ReadonlyArray<Label | "parcel">;
  /** Left out of what's watched, for motion and for what's found. */
  readonly masks: ReadonlyArray<Area>;
  readonly zones: ReadonlyArray<Zone>;
}

/** From the server: the cameras to watch. Each one replaces the last. */
export interface WatchMessage {
  readonly type: "watch";
  readonly cameras: ReadonlyArray<WatchedCamera>;
  /** Whether to keep a picture and an embedding of each find, for search. */
  readonly search: boolean;
}

/** From the server: a camera's own source saw motion, so look for a while. */
export interface MotionMessage {
  readonly type: "motion";
  readonly camera: string;
}

/** From the server: a picture to embed whole, such as of a camera's own find. */
export interface EmbedMessage {
  readonly type: "embed";
  readonly id: number;
  /** A JPEG, as base64. */
  readonly image: string;
}

export type Incoming = WatchMessage | MotionMessage | EmbedMessage;

/** To the server: the model's loaded, on this device. */
export interface ReadyMessage {
  readonly type: "ready";
  readonly device: string;
}

/**
 * To the server: something was found, or has gone. The same `id` starts and
 * ends it; one that stops moving for a while ends too, such as a car that
 * parks. One that walks into another zone starts again there, with the same
 * `id`, before it ends.
 */
export interface FoundMessage {
  readonly type: "found";
  readonly camera: string;
  readonly id: number;
  readonly label: Label;
  /** The zone it's in, or the last one it was in, or null when none has held it. */
  readonly zone: string | null;
  readonly box: Box;
  readonly score: number;
  readonly active: boolean;
}

/**
 * To the server: the person with this `id` carried something up and left
 * without it, as they go, with the zone they carried it surest in.
 */
export interface ParcelMessage {
  readonly type: "parcel";
  readonly camera: string;
  readonly id: number;
  readonly zone: string | null;
  /** How sure the parcel look was that they carried something. */
  readonly score: number;
}

/**
 * To the server, while search is on: the best look at a find, once, as its
 * track ends, or for a parcel its surest look as it's reported.
 */
export interface KeptMessage {
  readonly type: "kept";
  readonly camera: string;
  /** The track's id. */
  readonly id: number;
  readonly label: Label | "parcel";
  readonly zone: string | null;
  readonly box: Box;
  readonly score: number;
  /** When the picture was taken, as an ISO time. */
  readonly at: string;
  /** The whole picture as a JPEG, as base64. */
  readonly image: string;
  /** SigLIP's embedding of the box, its 32-bit floats as base64. */
  readonly embedding: string;
}

/** To the server: the embedding asked for with this `id`, or why there's none. */
export interface EmbeddedMessage {
  readonly type: "embedded";
  readonly id: number;
  readonly embedding: string | null;
  readonly message: string | null;
}

/**
 * To the detector run as search's text half: the words to embed, answered by
 * an `embedded` with the same `id`.
 */
export interface WordsRequest {
  readonly type: "words";
  readonly id: number;
  readonly words: string;
}

/** To the server: something went wrong, such as a stream that won't open. */
export interface ProblemMessage {
  readonly type: "problem";
  readonly camera: string | null;
  readonly message: string;
}

export type Outgoing =
  | ReadyMessage
  | FoundMessage
  | ParcelMessage
  | KeptMessage
  | EmbeddedMessage
  | ProblemMessage;
