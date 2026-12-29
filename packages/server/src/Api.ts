/**
 * The server's HTTP API, shared by the server, the web client and the CLI
 * so each side encodes and decodes the same shapes. Each group is named
 * after its path: sources, attention, cameras, recordings, events, the
 * server's health, its jobs and usage, the paired devices, what each device
 * is alerted to and backups. A camera's routes take its id as two path segments, so
 * `swann/3` reads as itself, such as `/api/cameras/swann/3/recordings`.
 *
 * @module
 */
import {
  Attention,
  Camera,
  CameraEvent,
  CameraId,
  CameraKey,
  CameraStatus,
  Details,
  EventKind,
  FoundMatch,
  InvalidSettings,
  KindInfo,
  LightCommand,
  LightState,
  Limits,
  LocalDate,
  LocalMonth,
  LocalTime,
  NoRecordings,
  NotSupported,
  PictureCommand,
  PictureState,
  PtzCommand,
  PtzState,
  RecordedDay,
  Recording,
  Settings,
  SourceId,
  SourceInfo,
  SourceUnavailable,
  UnknownCamera,
  UnknownSource,
  UploadChange,
  UploadCheck,
  UploadState,
} from "@timmo001/kestrel-core";
import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";

/** Where the server serves go2rtc, which plays every camera live. */
export const go2rtcPath = "/go2rtc/";

/** Which of a camera's streams: the full one or the small sub stream. */
export const RecordedStream = Schema.Literals(["main", "sub"]);

/** A camera's id, as the two path segments of its routes. */
const cameraParams = { source: SourceId, camera: CameraKey };

/** No alert picture or find's picture has that id, or it's gone, or a camera has no frame to give right now. */
export class NoPicture extends Schema.TaggedError<NoPicture>()(
  "NoPicture",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {}

/** There are no words to search for, or too many. */
export class BadSearch extends Schema.TaggedError<BadSearch>()(
  "BadSearch",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

/** Search by description is off in the settings. */
export class SearchOff extends Schema.TaggedError<SearchOff>()(
  "SearchOff",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The text model search needs hasn't arrived yet. */
export class SearchDownloading extends Schema.TaggedError<SearchDownloading>()(
  "SearchDownloading",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

/** Too little memory is free to start the text model. */
export class SearchNoMemory extends Schema.TaggedError<SearchNoMemory>()(
  "SearchNoMemory",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

/** This machine can't run the search, or couldn't get what it needs to. */
export class SearchUnavailable extends Schema.TaggedError<SearchUnavailable>()(
  "SearchUnavailable",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

/** A camera's errors, on top of its own route's. */
const cameraErrors = [
  UnknownSource,
  UnknownCamera,
  NotSupported,
  SourceUnavailable,
] as const;

export class SourcesGroup extends HttpApiGroup.make("sources")
  .add(
    /** Each source, with whether it's connected. */
    HttpApiEndpoint.get("list", "/", {
      success: Schema.Array(SourceInfo),
    }),
    /** What a source shows about itself, such as a recorder's device, disks and channels. */
    HttpApiEndpoint.get("details", "/:source/details", {
      params: { source: SourceId },
      success: Details,
      error: [UnknownSource, NotSupported, SourceUnavailable],
    }),
    /** The kinds of source the server can run, and the settings each takes. */
    HttpApiEndpoint.get("kinds", "/kinds", {
      success: Schema.Array(KindInfo),
    }),
    /** Every source's settings and the camera labels, with secrets left out. */
    HttpApiEndpoint.get("settings", "/settings", {
      success: Settings,
    }),
    /**
     * Saves every source's settings and the camera labels, keeping each
     * secret left out, and restarts the sources that changed.
     */
    HttpApiEndpoint.put("save", "/settings", {
      payload: Settings,
      success: Settings,
      error: InvalidSettings,
    }),
    /** Whether a source's cameras send their clips to Kestrel now. */
    HttpApiEndpoint.get("uploads", "/:source/uploads", {
      params: { source: SourceId },
      success: UploadState,
      error: [UnknownSource, NotSupported, SourceUnavailable],
    }),
    /** Points a source's cameras at Kestrel, or stops them sending, and says how it went. */
    HttpApiEndpoint.put("sendUploads", "/:source/uploads", {
      params: { source: SourceId },
      payload: UploadChange,
      success: UploadCheck,
      error: [UnknownSource, NotSupported, SourceUnavailable],
    }),
  )
  .prefix("/api/sources") {}

export class AttentionGroup extends HttpApiGroup.make("attention")
  .add(
    /** What needs you: the status source the CLI, the page and push read. */
    HttpApiEndpoint.get("list", "/", {
      success: Schema.Array(Attention),
    }),
  )
  .prefix("/api/attention") {}

export class CamerasGroup extends HttpApiGroup.make("cameras")
  .add(
    /**
     * Every camera and what it can do. A source that isn't connected yet
     * leaves its cameras out until it knows them.
     */
    HttpApiEndpoint.get("list", "/", {
      success: Schema.Array(Camera),
    }),
    HttpApiEndpoint.get("recordings", "/:source/:camera/recordings", {
      params: cameraParams,
      query: { date: LocalDate },
      success: Schema.Array(Recording),
      error: cameraErrors,
    }),
    /**
     * What a camera recorded between two times, as fragmented MP4 that
     * plays as it arrives. It runs across recordings, with the gaps between
     * them closed up, and starts at the key frame group at `begin`. With
     * `download`, it comes as a file to save.
     */
    HttpApiEndpoint.get("video", "/:source/:camera/video", {
      params: cameraParams,
      query: {
        begin: LocalTime,
        end: LocalTime,
        stream: Schema.optional(RecordedStream),
        download: Schema.optional(Schema.Literals(["true", "false"])),
        /**
         * Plays this many times faster than it was recorded, each frame
         * shortened to match. Browsers stop at 16 times, so this goes past
         * it; with key frames only (`every`), which come fastest.
         */
        speedUp: Schema.optional(
          Schema.NumberFromString.check(
            Schema.isInt(),
            Schema.isGreaterThanOrEqualTo(1),
            Schema.isLessThanOrEqualTo(4),
          ),
        ),
        /**
         * Key frames only, one per this many seconds of recording, from the
         * recorder's own fast forward: full resolution, far faster than the
         * full stream downloads.
         */
        every: Schema.optional(
          Schema.NumberFromString.check(
            Schema.isInt(),
            Schema.isGreaterThanOrEqualTo(1),
            Schema.isLessThanOrEqualTo(60),
          ),
        ),
      },
      success: HttpApiSchema.WithHeaders(
        HttpApiSchema.StreamUint8Array({ contentType: "video/mp4" }),
        { "content-disposition": Schema.String },
      ),
      error: [...cameraErrors, NoRecordings],
    }),
    /** A camera's still picture now, as its source sends it, such as a JPEG. */
    HttpApiEndpoint.get("still", "/:source/:camera/still", {
      params: cameraParams,
      success: Schema.Uint8Array.pipe(
        HttpApiSchema.asUint8Array({ contentType: "image/jpeg" }),
      ),
      error: cameraErrors,
    }),
    /**
     * A frame from a camera's live stream now, as a JPEG, such as for a live
     * alert's picture. Unlike `still`, it works for every camera that plays
     * live, and one that only has stills answers with its still.
     */
    HttpApiEndpoint.get("frame", "/:source/:camera/frame", {
      params: cameraParams,
      query: {
        /**
         * How wide the picture is, 1024 when left out. A still comes at its
         * own size.
         */
        width: Schema.optional(
          Schema.NumberFromString.check(
            Schema.isInt(),
            Schema.isGreaterThanOrEqualTo(160),
            Schema.isLessThanOrEqualTo(1920),
          ),
        ),
        /** The key of one of the camera's `views`, its main one when left out. */
        view: Schema.optional(Schema.String),
      },
      success: Schema.Uint8Array.pipe(
        HttpApiSchema.asUint8Array({ contentType: "image/jpeg" }),
      ),
      error: [NoPicture],
    }),
    /**
     * Where a camera that moves has its lens zoomed, its presets, its home
     * and how it follows what it sees.
     */
    HttpApiEndpoint.get("ptz", "/:source/:camera/ptz", {
      params: cameraParams,
      success: PtzState,
      error: cameraErrors,
    }),
    /**
     * Tells a camera to move, stop, zoom or go to a preset; saves, renames
     * or clears a preset; sends it home or makes where it points home; or
     * changes how it goes home or follows what it sees. A camera that's
     * moving stops by itself unless it's told to move again within a second.
     */
    HttpApiEndpoint.post("steer", "/:source/:camera/ptz", {
      params: cameraParams,
      payload: PtzCommand,
      error: cameraErrors,
    }),
    /** A camera's picture settings now, such as its hue and brightness. */
    HttpApiEndpoint.get("picture", "/:source/:camera/picture", {
      params: cameraParams,
      success: PictureState,
      error: cameraErrors,
    }),
    /**
     * Changes some of a camera's picture settings, or puts them back to its
     * defaults, and says what they are now.
     */
    HttpApiEndpoint.post("adjust", "/:source/:camera/picture", {
      params: cameraParams,
      payload: PictureCommand,
      success: PictureState,
      error: cameraErrors,
    }),
    /** Whether a camera's light is on. It's cheap to ask, so a page can keep up with it. */
    HttpApiEndpoint.get("light", "/:source/:camera/light", {
      params: cameraParams,
      success: LightState,
      error: cameraErrors,
    }),
    /**
     * Turns a camera's light on or off, and answers once the camera reports
     * it. A camera that doesn't within a few seconds is `SourceUnavailable`.
     */
    HttpApiEndpoint.post("setLight", "/:source/:camera/light", {
      params: cameraParams,
      payload: LightCommand,
      success: LightState,
      error: cameraErrors,
    }),
    /**
     * What a camera is busy with, such as how far along it is and how long is
     * left. It's cheap to ask, so a page can keep up with it. A camera that's
     * out of touch is `SourceUnavailable`, with none of its old values.
     */
    HttpApiEndpoint.get("status", "/:source/:camera/status", {
      params: cameraParams,
      success: CameraStatus,
      error: cameraErrors,
    }),
  )
  .prefix("/api/cameras") {}

export class RecordingsGroup extends HttpApiGroup.make("recordings")
  .add(
    /** Days with recordings in a month, on any camera or on one. */
    HttpApiEndpoint.get("days", "/days", {
      query: { month: LocalMonth, camera: Schema.optional(CameraId) },
      success: Schema.Array(RecordedDay),
      error: SourceUnavailable,
    }),
  )
  .prefix("/api/recordings") {}

export class EventsGroup extends HttpApiGroup.make("events")
  .add(
    /**
     * Events from every source, newest first: the newest ones, or a whole
     * day's, on one camera or of one kind.
     */
    HttpApiEndpoint.get("recent", "/", {
      query: {
        date: Schema.optional(LocalDate),
        camera: Schema.optional(CameraId),
        kind: Schema.optional(EventKind),
      },
      success: Schema.Array(CameraEvent),
    }),
    /** Events as they arrive, as server-sent events. */
    HttpApiEndpoint.get("live", "/live", {
      success: HttpApiSchema.StreamSse({ data: CameraEvent }),
    }),
    /**
     * What the detector has found and not yet seen end, in each zone, as the
     * event that started it, so something following `live` knows what's
     * already there.
     */
    HttpApiEndpoint.get("active", "/active", {
      success: Schema.Array(CameraEvent),
    }),
    /**
     * The kept finds closest to a description, closest first. Needs search by
     * description on. What's asked isn't logged or kept.
     */
    HttpApiEndpoint.get("search", "/search", {
      query: { q: Schema.String },
      success: Schema.Array(FoundMatch),
      error: [
        BadSearch,
        SearchOff,
        SearchDownloading,
        SearchNoMemory,
        SearchUnavailable,
      ],
    }),
    /** A find's picture, by the id `search` gives, as a JPEG. */
    HttpApiEndpoint.get("picture", "/pictures/:id", {
      params: { id: Schema.String },
      success: Schema.Uint8Array.pipe(
        HttpApiSchema.asUint8Array({ contentType: "image/jpeg" }),
      ),
      error: [NoPicture],
    }),
  )
  .prefix("/api/events") {}

export class SystemGroup extends HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/api/health"),
) {}

/** One look at how much of the machine Kestrel and everything else uses. */
export const UsageSample = Schema.Struct({
  /** When, in milliseconds since 1970. */
  at: Schema.Number,
  /** The machine's memory in all, in bytes, or the container's when it has a limit. */
  memory: Schema.Number,
  /** How much of it is free for use, in bytes. */
  memoryFree: Schema.Number,
  /** How much swap is in use, in bytes. */
  swapUsed: Schema.Number,
  /**
   * The share of the last 10 seconds something on the machine waited for
   * memory, as a percentage, from Linux's pressure figures; 0 without them.
   */
  memoryPressure: Schema.Number,
  /** The same for the disk. */
  diskPressure: Schema.Number,
  /** The machine's CPU cores. */
  cores: Schema.Number,
  /** The machine's load over the last minute. */
  load: Schema.Number,
  /** The memory Kestrel uses, with go2rtc and ffmpeg, in bytes. */
  kestrelMemory: Schema.Number,
  /** The CPU Kestrel uses, with go2rtc and ffmpeg, as a percentage of one core. */
  kestrelCpu: Schema.Number,
});

export type UsageSample = typeof UsageSample.Type;

/** One of Kestrel's processes: the server, go2rtc or an ffmpeg. */
export const ProcessUsage = Schema.Struct({
  name: Schema.String,
  /** In bytes. */
  memory: Schema.Number,
  /** As a percentage of one core. */
  cpu: Schema.Number,
});

export type ProcessUsage = typeof ProcessUsage.Type;

/** What a camera's recordings use in the recordings folder. */
export const StoredCamera = Schema.Struct({
  camera: Schema.String,
  files: Schema.Number,
  bytes: Schema.Number,
});

export type StoredCamera = typeof StoredCamera.Type;

/** The disk the recordings folder is on, and what's in it. */
export const DiskUsage = Schema.Struct({
  folder: Schema.String,
  /** In bytes. */
  total: Schema.Number,
  free: Schema.Number,
  /** What recordings use, as of the last count. */
  recordings: Schema.Number,
  /**
   * What recordings may use in all, in bytes: the disk share from Settings,
   * or less where that would leave the disk too full.
   */
  allowed: Schema.optional(Schema.Number),
  /** The disk share recordings may use from Settings, as a percentage. */
  diskShare: Schema.optional(Schema.Number),
  cameras: Schema.Array(StoredCamera),
  /** When recordings were last counted, as an ISO time. */
  counted: Schema.optional(Schema.String),
});

export type DiskUsage = typeof DiskUsage.Type;

/**
 * How much of the machine Kestrel uses now and over the last hour, against
 * the limits background work keeps to.
 */
export const UsageReport = Schema.Struct({
  limits: Limits,
  /** Why background work is waiting now, if it is. */
  holdUp: Schema.optional(Schema.String),
  now: UsageSample,
  processes: Schema.Array(ProcessUsage),
  disk: Schema.optional(DiskUsage),
  /** The last hour, oldest first. */
  history: Schema.Array(UsageSample),
});

export type UsageReport = typeof UsageReport.Type;

/** What a job does now: nothing until it's next due, working, waiting for room, or stopped by an error. */
export const JobState = Schema.Literals([
  "idle",
  "running",
  "waiting",
  "failed",
]);

export type JobState = typeof JobState.Type;

/** A recording a copy brought over from a source. */
export const CopiedRecording = Schema.Struct({
  camera: Schema.String,
  /** When it starts, by the source's local time. */
  begin: Schema.String,
  bytes: Schema.Number,
  /** When it was copied, as an ISO time. */
  at: Schema.String,
});

export type CopiedRecording = typeof CopiedRecording.Type;

/** How a copy is getting on with one source's recordings. */
export const CopySource = Schema.Struct({
  source: Schema.String,
  copied: Schema.Number,
  /** Still to copy in this pass. */
  left: Schema.Number,
  /** Copied in this pass, in bytes. */
  bytes: Schema.Number,
});

export type CopySource = typeof CopySource.Type;

/**
 * Work the server does by itself: copying recordings from sources,
 * recording a camera, clearing out old recordings, making or restoring a
 * backup, or detecting people, vehicles and animals.
 */
export const Job = Schema.Struct({
  /** Such as `copy`, `clear-out`, `detect` or `record:swann/3`. */
  id: Schema.String,
  kind: Schema.Literals([
    "copy",
    "record",
    "clear-out",
    "backup",
    "restore",
    "detect",
  ]),
  name: Schema.String,
  state: JobState,
  /** What it's doing or waiting for, in a few words. */
  detail: Schema.String,
  /** When it went into its state, as an ISO time. */
  since: Schema.String,
  /** How far through this pass it is. */
  progress: Schema.optional(
    Schema.Struct({
      done: Schema.Number,
      total: Schema.Number,
      bytes: Schema.Number,
    }),
  ),
  /** A copy's sources, in this pass. */
  sources: Schema.optional(Schema.Array(CopySource)),
  /** A copy's newest recordings, newest first. */
  recent: Schema.optional(Schema.Array(CopiedRecording)),
  lastRun: Schema.optional(
    Schema.Struct({ at: Schema.String, summary: Schema.String }),
  ),
  lastError: Schema.optional(
    Schema.Struct({ at: Schema.String, message: Schema.String }),
  ),
});

export type Job = typeof Job.Type;

/** How much an activity log entry matters. */
export const LogLevel = Schema.Literals(["info", "error"]);

export type LogLevel = typeof LogLevel.Type;

/**
 * One line of the activity log: a job's error or finished run. The server
 * keeps the last 7 days, up to 5 MB.
 */
export const LogEntry = Schema.Struct({
  /** When, as an ISO time. */
  at: Schema.String,
  /** The job's id, such as `copy` or `record:swann/3`. */
  job: Schema.String,
  /** The job's name, such as `Copy recordings from sources`. */
  name: Schema.String,
  level: LogLevel,
  message: Schema.String,
});

export type LogEntry = typeof LogEntry.Type;

/** What the server does by itself, and how much of the machine it uses. */
export class ActivityGroup extends HttpApiGroup.make("activity")
  .add(
    /** Each job, with what it's doing and how it's getting on. */
    HttpApiEndpoint.get("jobs", "/jobs", { success: Schema.Array(Job) }),
    /** Kestrel's use of memory, CPU and disk, now and over the last hour. */
    HttpApiEndpoint.get("usage", "/usage", { success: UsageReport }),
    /**
     * The activity log, newest first: the last `limit` entries, 200 by
     * default, optionally of one job or level.
     */
    HttpApiEndpoint.get("log", "/log", {
      query: {
        job: Schema.optional(Schema.String),
        level: Schema.optional(LogLevel),
        limit: Schema.optional(
          Schema.NumberFromString.check(
            Schema.isInt(),
            Schema.isGreaterThanOrEqualTo(1),
            Schema.isLessThanOrEqualTo(5000),
          ),
        ),
      },
      success: Schema.Array(LogEntry),
    }),
  )
  .prefix("/api/activity") {}

/**
 * What a paired device is, which says how it signs in: a cookie for a
 * browser, a token for the rest. `desktop` was the desktop app, gone now,
 * kept so devices it paired still read.
 */
export const DeviceKind = Schema.Literals([
  "browser",
  "desktop",
  "cli",
  "android",
  "home-assistant",
]);

export type DeviceKind = typeof DeviceKind.Type;

/**
 * What a device may do: everything, or only read the cameras and their
 * pictures, such as for a widget on a phone that can be lost. Left out, it's
 * `full`.
 */
export const DeviceScope = Schema.Literals(["full", "pictures"]);

export type DeviceScope = typeof DeviceScope.Type;

/** A device paired with the server. */
export const Device = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  kind: DeviceKind,
  /** When it paired, as an ISO time. */
  pairedAt: Schema.String,
  /** When it last used the server, as an ISO time. */
  lastSeen: Schema.optional(Schema.String),
  scope: Schema.optional(DeviceScope),
});

export interface Device extends Schema.Schema.Type<typeof Device> {}

/**
 * The server, as a device sees it: an id that stays the same when its
 * address changes, its name, its version, which a client must match, and
 * the port it serves live streams on over RTSP, `null` when it doesn't.
 * Servers before the RTSP gate leave `rtsp` out.
 */
export const ServerInfo = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  rtsp: Schema.optionalKey(Schema.NullOr(Schema.Int)),
});

export interface ServerInfo extends Schema.Schema.Type<typeof ServerInfo> {}

/** A one-time code to pair a device with. */
export const PairingCode = Schema.Struct({
  /** Such as `ABCDEFGH`. */
  code: Schema.String,
  /** When it stops working, as an ISO time. */
  expires: Schema.String,
  /**
   * The page that pairs with it, for a QR code, or nothing when the server
   * has no address other devices can reach.
   */
  link: Schema.optional(Schema.String),
  /**
   * The same page at the address devices outside the network reach, or
   * nothing when the server has none (`KESTREL_REMOTE_URL`).
   */
  remoteLink: Schema.optional(Schema.String),
});

export interface PairingCode extends Schema.Schema.Type<typeof PairingCode> {}

export const PairRequest = Schema.Struct({
  code: Schema.String,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  kind: DeviceKind,
  /** What it may do, `full` when left out. A browser can't ask for `pictures`. */
  scope: Schema.optional(DeviceScope),
});

export interface PairRequest extends Schema.Schema.Type<typeof PairRequest> {}

/** A device that just paired, with its token, shown this once. A browser gets a cookie instead. */
export const Paired = Schema.Struct({
  device: Device,
  server: ServerInfo,
  token: Schema.optional(Schema.String),
});

export interface Paired extends Schema.Schema.Type<typeof Paired> {}

/** A one-time path under the server's address, such as a backup's download. */
export const SignInLink = Schema.Struct({ path: Schema.String });

export interface SignInLink extends Schema.Schema.Type<typeof SignInLink> {}

/** A code that's wrong, used or past its time. */
export class PairingRefused extends Schema.TaggedError<PairingRefused>()(
  "PairingRefused",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {}

/** The request came from a device that isn't paired, which every route but pairing answers with. */
export class Unpaired extends Schema.TaggedError<Unpaired>()(
  "Unpaired",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {}

/** A device that can only see pictures asked for something else. */
export class PicturesOnly extends Schema.TaggedError<PicturesOnly>()(
  "PicturesOnly",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {}

/**
 * The client runs another version of Kestrel than the server, which every
 * route but the server's health and info answers with.
 */
export class VersionMismatch extends Schema.TaggedError<VersionMismatch>()(
  "VersionMismatch",
  { message: Schema.String, server: Schema.String, client: Schema.String },
  { httpApiStatus: 426 },
) {}

/** No paired device has that id. */
export class UnknownDevice extends Schema.TaggedError<UnknownDevice>()(
  "UnknownDevice",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {}

/** Where a device pairs, and the paired devices. */
export class DevicesGroup extends HttpApiGroup.make("devices")
  .add(
    /** The server's id and name. Open to anyone, so a device can tell which server it found. */
    HttpApiEndpoint.get("server", "/server", { success: ServerInfo }),
    /** Pairs a device with a code. Open to anyone; the code is the proof. */
    HttpApiEndpoint.post("pair", "/pair", {
      payload: PairRequest,
      success: Paired,
      error: PairingRefused,
    }),
    /** A new one-time code for another device to pair with. */
    HttpApiEndpoint.post("code", "/code", { success: PairingCode }),
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(Device) }),
    /** Unpairs a device, so its token stops working. */
    HttpApiEndpoint.delete("revoke", "/:id", {
      params: { id: Schema.String },
      error: UnknownDevice,
    }),
  )
  .prefix("/api/devices") {}

/** A release of Kestrel and its notes. */
export const Release = Schema.Struct({
  version: Schema.String,
  /** When it was published, in ISO 8601. */
  date: Schema.String,
  /** Its page on GitHub. */
  url: Schema.String,
  /** Its whole notes, as Markdown. */
  notes: Schema.String,
});

export interface Release extends Schema.Schema.Type<typeof Release> {}

/** The newest releases, and the version the server runs. */
export const ReleaseList = Schema.Struct({
  version: Schema.String,
  /** Newest first, stable releases only. */
  releases: Schema.Array(Release),
  /** The page listing every release. */
  more: Schema.String,
});

export interface ReleaseList extends Schema.Schema.Type<typeof ReleaseList> {}

/** GitHub couldn't be reached or refused, and there's no list kept. */
export class ReleasesUnavailable extends Schema.TaggedError<ReleasesUnavailable>()(
  "ReleasesUnavailable",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

export class ReleasesGroup extends HttpApiGroup.make("releases")
  .add(
    /** The newest releases' notes, asked of GitHub and kept for a while. */
    HttpApiEndpoint.get("list", "/", {
      success: ReleaseList,
      error: ReleasesUnavailable,
    }),
  )
  .prefix("/api/releases") {}

/** The kinds of event a device can be alerted to. */
export const AlertKind = Schema.Literals([
  "motion",
  "PIR",
  "person",
  "vehicle",
  "animal",
  "parcel",
  "doorbell",
]);

export type AlertKind = typeof AlertKind.Type;

/** The kinds a device is alerted to on a camera it hasn't picked any for: all but plain motion, which is the noisy one. */
export const defaultAlertKinds: ReadonlyArray<AlertKind> = [
  "PIR",
  "person",
  "vehicle",
  "animal",
  "parcel",
  "doorbell",
];

/** What an alert can be about: a camera's kind of event, or a problem with the server. */
export const AnyAlertKind = Schema.Union([
  AlertKind,
  Schema.Literal("attention"),
]);

export type AnyAlertKind = typeof AnyAlertKind.Type;

/** The kinds whose alerts play a sound on a device that hasn't picked: someone at the door, a parcel left there, and the doorbell. */
export const defaultAlertSounds: ReadonlyArray<AnyAlertKind> = [
  "person",
  "parcel",
  "doorbell",
];

/** The zones a kind only alerts from, such as vehicles on the Drive alone. */
export const KindZones = Schema.Struct({
  kind: AlertKind,
  /** The zones' names. Something found outside them doesn't alert. */
  zones: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
});

export interface KindZones extends Schema.Schema.Type<typeof KindZones> {}

/** The kinds one camera alerts a device to, and where. */
export const CameraAlerts = Schema.Struct({
  camera: CameraId,
  kinds: Schema.Array(AlertKind),
  /** Kinds that alert from some zones alone; the rest alert from anywhere. */
  zones: Schema.optionalKey(Schema.Array(KindZones)),
});

export interface CameraAlerts extends Schema.Schema.Type<typeof CameraAlerts> {}

/**
 * What one device is alerted to, by the push client id its browser or app
 * keeps: the server's own alerts, such as a lost connection or a bad disk,
 * and each camera's kinds. A camera it lists no kinds for takes the default
 * ones, so a camera added later alerts it too.
 */
export const AlertRules = Schema.Struct({
  client: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  attention: Schema.Boolean,
  cameras: Schema.Array(CameraAlerts),
  /**
   * The kinds whose alerts play a sound while Kestrel is open on the device;
   * without it, `defaultAlertSounds`.
   */
  sounds: Schema.optionalKey(Schema.Array(AnyAlertKind)),
});

export interface AlertRules extends Schema.Schema.Type<typeof AlertRules> {}

/** A camera a device can be alerted about, with its label or name, the kinds of event it reports and its detection zones. */
export const AlertCamera = Schema.Struct({
  camera: CameraId,
  name: Schema.String,
  kinds: Schema.Array(AlertKind),
  /** The names of the zones drawn for its detection, which person, vehicle and animal alerts can be limited to. */
  zones: Schema.Array(Schema.String),
});

export interface AlertCamera extends Schema.Schema.Type<typeof AlertCamera> {}

/** One device's rules, and the cameras they can cover. */
export const AlertSettings = Schema.Struct({
  rules: AlertRules,
  cameras: Schema.Array(AlertCamera),
});

export interface AlertSettings extends Schema.Schema.Type<
  typeof AlertSettings
> {}

/** Every device's rules, with the paired device that saved them and whether it has push. */
export const DeviceAlerts = Schema.Struct({
  ...AlertRules.fields,
  /** The paired device that saved them, or `null` from this machine with no sign-in. */
  device: Schema.NullOr(Schema.String),
  /** Whether the client has a push subscription. */
  push: Schema.Boolean,
});

export interface DeviceAlerts extends Schema.Schema.Type<typeof DeviceAlerts> {}

/** An alert as sent to a device. */
export const Alert = Schema.Struct({
  /** Such as `Person at Front Door`, or `Kestrel` for the server's own. */
  title: Schema.String,
  body: Schema.optionalKey(Schema.String),
  camera: Schema.NullOr(CameraId),
  kind: AnyAlertKind,
  /** The zone what was found was in, for Kestrel's own detections. */
  zone: Schema.optionalKey(Schema.String),
  /** The page it opens, relative to the app's root, such as the camera on Live. */
  link: Schema.String,
  /** A camera's recording, on Recordings at the camera from just before the event. */
  recording: Schema.optionalKey(Schema.String),
  /** The camera's picture as it alerted, relative to the app's root, kept for a day. */
  image: Schema.optionalKey(Schema.String),
  /** The same for each camera and kind, so a newer alert replaces the last. */
  tag: Schema.String,
  /** When the server sent it, as an ISO time. */
  at: Schema.String,
});

export interface Alert extends Schema.Schema.Type<typeof Alert> {}

/**
 * A test alert for one device: as one of its real cameras would send it, by
 * the device's own sound picks, to that device alone.
 */
export const TestAlert = Schema.Struct({
  /** The device's push client id. */
  client: AlertRules.fields.client,
  camera: CameraId,
  kind: AlertKind,
});

export interface TestAlert extends Schema.Schema.Type<typeof TestAlert> {}

/** What each device is alerted to, and the alerts themselves. */
export class AlertsGroup extends HttpApiGroup.make("alerts")
  .add(
    /** Every device's rules. */
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(DeviceAlerts) }),
    /** One device's rules, by its push client id, with the cameras they can cover. */
    HttpApiEndpoint.get("rules", "/rules", {
      query: { client: AlertRules.fields.client },
      success: AlertSettings,
    }),
    /** Saves one device's rules. */
    HttpApiEndpoint.put("save", "/rules", {
      payload: AlertRules,
      success: AlertSettings,
    }),
    /** Sends one device a test alert from one of its cameras, and answers the alert it sent. */
    HttpApiEndpoint.post("test", "/test", {
      payload: TestAlert,
      success: Alert,
      error: [UnknownCamera],
    }),
    /** A camera's picture as it alerted, by the id in the alert's `image`, as a JPEG. */
    HttpApiEndpoint.get("picture", "/pictures/:id", {
      params: { id: Schema.String },
      success: Schema.Uint8Array.pipe(
        HttpApiSchema.asUint8Array({ contentType: "image/jpeg" }),
      ),
      error: [NoPicture],
    }),
  )
  .prefix("/api/alerts") {}

/** What goes in a backup. Settings and the server's own files always do. */
export const BackupRequest = Schema.Struct({
  /** Whether recordings go in; they do unless this is `false`. */
  recordings: Schema.optional(Schema.Boolean),
  /** Only these cameras' recordings, by id, such as `swann/3`; every camera's by default. */
  cameras: Schema.optional(Schema.Array(Schema.String)),
  /** Only recordings from this day on. */
  from: Schema.optional(LocalDate),
  /** Only recordings up to and including this day. */
  to: Schema.optional(LocalDate),
  /**
   * Only recordings with footage from the last this many hours, each in
   * whole; not with `from` or `to`.
   */
  hours: Schema.optional(
    Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  ),
  /** Locks the backup with this passphrase, which restoring it then needs. */
  passphrase: Schema.optional(Schema.String.check(Schema.isMinLength(1))),
}).check(
  Schema.makeFilter((request) =>
    request.hours === undefined ||
    (request.from === undefined && request.to === undefined)
      ? undefined
      : "hours can't go with from or to",
  ),
);

export interface BackupRequest extends Schema.Schema.Type<
  typeof BackupRequest
> {}

/** About how big a backup comes out, and whether one fits on the server. */
export const BackupSize = Schema.Struct({
  bytes: Schema.Number,
  /** The bytes a backup kept in the backups folder has room for. */
  room: Schema.Number,
  fits: Schema.Boolean,
});

export interface BackupSize extends Schema.Schema.Type<typeof BackupSize> {}

/** A backup in the server's backups folder. */
export const BackupFile = Schema.Struct({
  /** Such as `kestrel-2026-11-15T23-40-12.kestrel-backup`. */
  name: Schema.String,
  bytes: Schema.Number,
  /** When it was made, as an ISO time. */
  modified: Schema.String,
  /** Whether it's locked with a passphrase. */
  locked: Schema.Boolean,
});

export interface BackupFile extends Schema.Schema.Type<typeof BackupFile> {}

/** What a restore does with the recordings already here: keeps them beside the backup's, or drops them. */
export const RestoreMode = Schema.Literals(["merge", "replace"]);

export type RestoreMode = typeof RestoreMode.Type;

export const RestoreRequest = Schema.Struct({
  /** `merge` by default. */
  recordings: Schema.optional(RestoreMode),
  /** The passphrase a locked backup needs. */
  passphrase: Schema.optional(Schema.String),
});

export interface RestoreRequest extends Schema.Schema.Type<
  typeof RestoreRequest
> {}

/**
 * The header an uploaded backup's passphrase comes in, encoded as a URI
 * component, so it stays out of the address and the request log.
 */
export const passphraseHeader = "x-kestrel-passphrase";

/** What a backup locked with a passphrase starts with, so one can be told apart before it's sent. */
export const lockedMark = "KESTRELX";

/** A backup that can't be made or restored, such as one with the wrong passphrase. */
export class BackupError extends Schema.TaggedError<BackupError>()(
  "BackupError",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

/** No backup has that name, or a download link that's used or past its time. */
export class UnknownBackup extends Schema.TaggedError<UnknownBackup>()(
  "UnknownBackup",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {}

const backupName = { name: Schema.String };

const backupStream = HttpApiSchema.WithHeaders(
  HttpApiSchema.StreamUint8Array({ contentType: "application/octet-stream" }),
  { "content-disposition": Schema.String },
);

/**
 * Backups of the settings, the server's own files, such as its id and
 * paired devices, and the recordings: made in the backups folder or
 * downloaded, and restored from either. A restore restarts the server.
 */
export class BackupsGroup extends HttpApiGroup.make("backups")
  .add(
    /** The backups in the backups folder, newest first. */
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(BackupFile) }),
    /**
     * About how big a backup made as this asks comes out, in bytes, and
     * whether there's room to keep it on the server.
     */
    HttpApiEndpoint.post("size", "/size", {
      payload: BackupRequest,
      success: BackupSize,
      error: BackupError,
    }),
    /**
     * Starts making a backup in the backups folder, as the `backup` job, and
     * says its name; refused where it won't fit on the disk.
     */
    HttpApiEndpoint.post("create", "/", {
      payload: BackupRequest,
      success: Schema.Struct(backupName),
      error: BackupError,
    }),
    /**
     * A one-time path, under the server's address, that downloads a new
     * backup as it's made, for 5 minutes.
     */
    HttpApiEndpoint.post("link", "/download", {
      payload: BackupRequest,
      success: SignInLink,
    }),
    HttpApiEndpoint.get("download", "/download/:code", {
      params: { code: Schema.String },
      success: backupStream,
      error: UnknownBackup,
    }),
    /** A backup from the backups folder, as a file to save. */
    HttpApiEndpoint.get("file", "/files/:name", {
      params: backupName,
      success: backupStream,
      error: UnknownBackup,
    }),
    HttpApiEndpoint.delete("remove", "/files/:name", {
      params: backupName,
      error: UnknownBackup,
    }),
    /**
     * Starts restoring a backup from the backups folder, as the `restore`
     * job; the server restarts once it's read.
     */
    HttpApiEndpoint.post("restore", "/files/:name/restore", {
      params: backupName,
      payload: RestoreRequest,
      error: [UnknownBackup, BackupError],
    }),
    /**
     * Restores the backup this request carries, with its passphrase in
     * `x-kestrel-passphrase`; the server restarts once it's read.
     */
    HttpApiEndpoint.post("upload", "/restore", {
      query: { recordings: Schema.optional(RestoreMode) },
      headers: { [passphraseHeader]: Schema.optional(Schema.String) },
      payload: HttpApiSchema.StreamUint8Array(),
      error: BackupError,
    }),
  )
  .prefix("/api/backups") {}

export class Api extends HttpApi.make("kestrel")
  .add(SourcesGroup)
  .add(AttentionGroup)
  .add(CamerasGroup)
  .add(RecordingsGroup)
  .add(EventsGroup)
  .add(SystemGroup)
  .add(ActivityGroup)
  .add(DevicesGroup)
  .add(AlertsGroup)
  .add(BackupsGroup)
  .add(ReleasesGroup) {}

/** The cookie a paired browser signs in with. */
export const sessionCookie = "kestrel_session";
