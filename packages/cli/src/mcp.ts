/**
 * The MCP server: the CLI's operations as read-only tools. Failures go back
 * to the client as the tool's result, so an agent can read them and carry on.
 *
 * @module
 */
import { BunStdio } from "@effect/platform-bun";
import {
  Attention,
  Camera,
  CameraEvent,
  cameraParts,
  CameraStatus,
  Details,
  EventKind,
  LightState,
  LocalDate,
  LocalMonth,
  RecordedDay,
  Recording,
  Settings,
  SourceId,
  SourceInfo,
  version,
} from "@timmo001/kestrel-core";
import { browse } from "@timmo001/kestrel-core/discovery";
import {
  BackupFile,
  Device,
  DeviceAlerts,
  Job,
  UsageReport,
} from "@timmo001/kestrel-server/api";
import { Effect, Layer, Option, Schema } from "effect";
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai";
import {
  ClientError,
  resolveCamera,
  resolveSource,
  ServerClient,
} from "./operations.ts";

const Status = Tool.make("status", {
  description:
    "What needs you, and each source's connection, clock, storage and cameras",
  success: Schema.Struct({
    sources: Schema.Array(SourceInfo),
    alerts: Schema.Number,
    attention: Schema.Array(Attention),
    details: Schema.Array(
      Schema.Struct({ source: SourceId, details: Details }),
    ),
  }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const DetailsTool = Tool.make("details", {
  description:
    "A source's details: its facts, clock, storage and each camera's state",
  parameters: Schema.Struct({
    source: Schema.optional(
      Schema.String.annotate({
        description:
          "The source, such as swann; the only one with details by default",
      }),
    ),
  }),
  success: Details,
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const Sources = Tool.make("sources", {
  description:
    "Every source's settings and the names given to cameras, as the Settings page shows them, with no secrets",
  success: Settings,
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const Cameras = Tool.make("cameras", {
  description:
    "Every camera's id, name and what it can do, with its live stream names",
  success: Schema.Struct({ cameras: Schema.Array(Camera) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const Light = Tool.make("light", {
  description:
    "Whether a camera's light is on, for a camera whose controls have one",
  parameters: Schema.Struct({
    camera: Schema.String.annotate({
      description:
        "The camera's id, such as swann/3; while there's one source, its own id, such as 3",
    }),
  }),
  success: LightState,
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const CameraStatusTool = Tool.make("camera_status", {
  description:
    "What one camera is busy with, for a camera whose status is true: what it's doing, how far through it is, the seconds left and the like, such as a printer's print, each null while it doesn't apply",
  parameters: Schema.Struct({
    camera: Schema.String.annotate({
      description:
        "The camera's id, such as swann/3; while there's one source, its own id, such as 3",
    }),
  }),
  success: CameraStatus,
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const Recordings = Tool.make("recordings", {
  description: "A camera's recordings on one day, with why each was made",
  parameters: Schema.Struct({
    camera: Schema.String.annotate({
      description:
        "The camera's id, such as swann/3; while there's one source, its own id, such as 3",
    }),
    date: LocalDate.annotate({ description: "The day, such as 2026-11-11" }),
  }),
  success: Schema.Struct({ recordings: Schema.Array(Recording) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const Days = Tool.make("days", {
  description: "The days in a month that have recordings on any camera",
  parameters: Schema.Struct({
    month: LocalMonth.annotate({ description: "The month, such as 2026-11" }),
  }),
  success: Schema.Struct({ days: Schema.Array(RecordedDay) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const Events = Tool.make("events", {
  description:
    "Events, such as motion and PIR, from every source, kept for 30 days: the newest 200, or a whole day's",
  parameters: Schema.Struct({
    date: Schema.optional(
      LocalDate.annotate({
        description: "A whole day's events, such as 2026-11-11",
      }),
    ),
    camera: Schema.optional(
      Schema.String.annotate({
        description:
          "Only this camera's, such as swann/3; while there's one source, its own id, such as 3",
      }),
    ),
    kind: Schema.optional(
      EventKind.annotate({
        description: "Only events of this kind, such as motion",
      }),
    ),
  }),
  success: Schema.Struct({ events: Schema.Array(CameraEvent) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const DevicesTool = Tool.make("devices", {
  description:
    "The devices paired with the server, such as browsers, phones and this CLI",
  success: Schema.Struct({ devices: Schema.Array(Device) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const AlertsTool = Tool.make("alerts", {
  description:
    "What each device is alerted to: its push client, the paired device that saved it, whether it has push, server problems, and each camera's kinds",
  success: Schema.Struct({ alerts: Schema.Array(DeviceAlerts) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const ServersTool = Tool.make("servers", {
  description: "The Kestrel servers on this network, found over mDNS",
  success: Schema.Struct({
    servers: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        version: Schema.String,
        url: Schema.String,
        addresses: Schema.Array(Schema.String),
        port: Schema.Number,
      }),
    ),
  }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const JobsTool = Tool.make("jobs", {
  description:
    "What the server does by itself, such as copying recordings from sources, recording each camera and clearing out old recordings: each job's state, progress, last run and last error, with the recordings copied lately",
  success: Schema.Struct({ jobs: Schema.Array(Job) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const UsageTool = Tool.make("usage", {
  description:
    "The server's memory and CPU, with go2rtc and ffmpeg, against the limits background work keeps to, the machine's memory and load, the recordings' disk use by camera, and whether background work is waiting and why",
  success: UsageReport,
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const BackupsTool = Tool.make("backups", {
  description:
    "The backups kept in the server's backups folder: each one's name, size, when it was made and whether it's locked with a passphrase",
  success: Schema.Struct({ backups: Schema.Array(BackupFile) }),
  failure: ClientError,
  failureMode: "return",
}).annotate(Tool.Readonly, true);

const Tools = Toolkit.make(
  Status,
  DetailsTool,
  Sources,
  Cameras,
  Light,
  CameraStatusTool,
  Recordings,
  Days,
  Events,
  DevicesTool,
  AlertsTool,
  JobsTool,
  UsageTool,
  ServersTool,
  BackupsTool,
);

const handlers = Effect.gen(function* () {
  const client = yield* ServerClient;

  return Tools.of({
    status: Effect.fn("mcp.status")(function* () {
      const sources = yield* client.call((api) => api.sources.list());
      const attention = yield* client.call((api) => api.attention.list());

      const details = yield* Effect.forEach(
        sources.filter(
          (source) => source.details && source.connection.connected,
        ),
        (source) =>
          client
            .call((api) =>
              api.sources.details({ params: { source: source.id } }),
            )
            .pipe(
              Effect.map((found) => ({ source: source.id, details: found })),
            ),
      );

      return {
        sources,
        alerts: attention.filter((item) => item.level === "alert").length,
        attention,
        details,
      };
    }),
    details: Effect.fn("mcp.details")(function* ({ source }) {
      const found = yield* resolveSource(Option.fromUndefinedOr(source)).pipe(
        Effect.provideService(ServerClient, client),
      );

      return yield* client.call((api) =>
        api.sources.details({ params: { source: found.id } }),
      );
    }),
    sources: () => client.call((api) => api.sources.settings()),
    cameras: () =>
      client
        .call((api) => api.cameras.list())
        .pipe(Effect.map((list) => ({ cameras: list }))),
    light: Effect.fn("mcp.light")(function* ({ camera }) {
      const id = yield* resolveCamera(camera).pipe(
        Effect.provideService(ServerClient, client),
      );

      return yield* client.call((api) =>
        api.cameras.light({ params: cameraParts(id) }),
      );
    }),
    camera_status: Effect.fn("mcp.cameraStatus")(function* ({ camera }) {
      const id = yield* resolveCamera(camera).pipe(
        Effect.provideService(ServerClient, client),
      );

      return yield* client.call((api) =>
        api.cameras.status({ params: cameraParts(id) }),
      );
    }),
    recordings: Effect.fn("mcp.recordings")(function* ({ camera, date }) {
      const id = yield* resolveCamera(camera).pipe(
        Effect.provideService(ServerClient, client),
      );

      const list = yield* client.call((api) =>
        api.cameras.recordings({ params: cameraParts(id), query: { date } }),
      );

      return { recordings: list };
    }),
    days: ({ month }) =>
      client
        .call((api) => api.recordings.days({ query: { month } }))
        .pipe(Effect.map((list) => ({ days: list }))),
    events: Effect.fn("mcp.events")(function* ({ date, camera, kind }) {
      const id =
        camera === undefined
          ? undefined
          : yield* resolveCamera(camera).pipe(
              Effect.provideService(ServerClient, client),
            );

      const list = yield* client.call((api) =>
        api.events.recent({
          query: {
            ...(date !== undefined && { date }),
            ...(id !== undefined && { camera: id }),
            ...(kind !== undefined && { kind }),
          },
        }),
      );

      return { events: list };
    }),
    devices: () =>
      client
        .call((api) => api.devices.list())
        .pipe(Effect.map((list) => ({ devices: list }))),
    alerts: () =>
      client
        .call((api) => api.alerts.list())
        .pipe(Effect.map((list) => ({ alerts: list }))),
    jobs: () =>
      client
        .call((api) => api.activity.jobs())
        .pipe(Effect.map((list) => ({ jobs: list }))),
    usage: () => client.call((api) => api.activity.usage()),
    servers: () =>
      browse("3 seconds").pipe(Effect.map((found) => ({ servers: found }))),
    backups: () =>
      client
        .call((api) => api.backups.list())
        .pipe(Effect.map((list) => ({ backups: list }))),
  });
});

/** Serves the operations over MCP on stdio until the client goes. */
export const serveMcp = McpServer.toolkit(Tools).pipe(
  Layer.provide(Tools.toLayer(handlers)),
  Layer.provide(
    McpServer.layerStdio({
      name: "kestrel",
      version,
      protocols: [McpProtocol.v2026_07_28, McpProtocol.v2025_11_25],
    }),
  ),
  Layer.provide(BunStdio.layer),
  Layer.launch,
);
