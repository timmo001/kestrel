/**
 * The API's handlers, a group at a time, over the sources: each finds the
 * source or camera it's asked for, checks the source can do it, and passes
 * the call on.
 *
 * @module
 */
import {
  cameraId,
  type Camera,
  type CameraId,
  type CameraLabel,
  type LiveFeed,
  type Source,
  type SourceInfo,
  version,
} from "@timmo001/kestrel-core";
import { toMp4 } from "@timmo001/kestrel-format-mp4";
import { Effect, Layer, Option, Stream } from "effect";
import {
  HttpMiddleware,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import {
  HttpApiBuilder,
  HttpApiSchema,
  HttpApiSecurity,
} from "effect/http-api";
import { ActivityLog } from "./ActivityLog.ts";
import { AlertPictures } from "./AlertPictures.ts";
import { Pictures } from "./Pictures.ts";
import { Releases } from "./Releases.ts";
import { Alerts } from "./Alerts.ts";
import { Api, NoPicture, passphraseHeader, sessionCookie } from "./Api.ts";
import { Search } from "./Search.ts";
import { SearchStore } from "./SearchStore.ts";
import { Attention } from "./Attention.ts";
import { Backups, type Download } from "./Backups.ts";
import { cookieOptions, Devices } from "./Devices.ts";
import { EventStore } from "./EventStore.ts";
import { Identity } from "./Identity.ts";
import {
  Go2rtc,
  type SmallStreams,
  streamNames,
  viewsOf,
} from "./go2rtc/Go2rtc.ts";
import { Rtsp } from "./go2rtc/Rtsp.ts";
import { Jobs } from "./Jobs.ts";
import { Library } from "./Library.ts";
import { capability, Sources } from "./Sources.ts";
import { Uploads } from "./Uploads.ts";
import { Usage } from "./Usage.ts";

const SourcesHandlers = HttpApiBuilder.group(
  Api,
  "sources",
  Effect.fn(function* (handlers) {
    const sources = yield* Sources;
    const uploads = yield* Uploads;

    return handlers
      .handle("list", () =>
        sources.all.pipe(
          Effect.flatMap((all) =>
            Effect.forEach(all, (source) =>
              source.connection.pipe(
                Effect.map((connection): SourceInfo => ({
                  id: source.id,
                  kind: source.kind,
                  name: source.name,
                  connection,
                  details: source.details !== undefined,
                  uploads: source.uploads !== undefined,
                })),
              ),
            ),
          ),
        ),
      )
      .handle("kinds", () => Effect.succeed(sources.kinds))
      .handle("settings", () => sources.settings)
      .handle("save", ({ payload }) => sources.save(payload))
      .handle("uploads", ({ params }) =>
        sources.find(params.source).pipe(Effect.flatMap(uploads.state)),
      )
      .handle("sendUploads", ({ params, payload }) =>
        sources
          .find(params.source)
          .pipe(Effect.flatMap((source) => uploads.change(source, payload.on))),
      )
      .handle("details", ({ params }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((source) =>
            capability(source, source.details, "details"),
          ),
          Effect.flatten,
        ),
      );
  }),
);

const AttentionHandlers = HttpApiBuilder.group(
  Api,
  "attention",
  Effect.fn(function* (handlers) {
    const attention = yield* Attention;

    return handlers.handle("list", () => attention.list);
  }),
);

/**
 * A source's cameras, with their stream names and labels, whether you've
 * turned each off, and whether the library has recordings of each; a source
 * that isn't ready yet has none.
 */
const camerasOf = (
  source: Source,
  labels: ReadonlyArray<CameraLabel>,
  off: ReadonlyArray<CameraId>,
  recorded: ReadonlyArray<string>,
  smalls: SmallStreams,
) =>
  Effect.gen(function* () {
    const cameras = yield* source.cameras;

    const feeds = yield* source.live.pipe(
      Effect.orElseSucceed((): ReadonlyArray<LiveFeed> => []),
    );

    return cameras.map((camera): Camera => {
      const feed = feeds.find((each) => each.camera === camera.id);
      const enabled = !off.includes(camera.id);

      return {
        id: camera.id,
        source: source.id,
        name: camera.name,
        label: labels.find((each) => each.camera === camera.id)?.label ?? null,
        channel: camera.channel,
        signal: camera.signal,
        enabled,
        live:
          camera.live && feed !== undefined ? streamNames(feed, smalls) : null,
        views: camera.live && feed !== undefined ? viewsOf(feed, smalls) : [],
        controls: {
          ptz:
            camera.ptz !== undefined && source.ptz !== undefined
              ? camera.ptz
              : null,
          picture:
            camera.picture !== undefined && source.picture !== undefined
              ? camera.picture
              : null,
          light: camera.light === true && source.light !== undefined,
        },
        status: camera.status === true && source.status !== undefined,
        still: enabled && camera.still && source.stills !== undefined,
        stillEvery: camera.stillEvery ?? null,
        recordings: recorded.includes(camera.id),
        events: camera.events && source.events !== undefined,
      };
    });
  }).pipe(Effect.orElseSucceed((): ReadonlyArray<Camera> => []));

const CamerasHandlers = HttpApiBuilder.group(
  Api,
  "cameras",
  Effect.fn(function* (handlers) {
    const sources = yield* Sources;
    const library = yield* Library;
    const pictures = yield* Pictures;
    const go2rtc = yield* Go2rtc;

    return handlers
      .handle("list", () =>
        Effect.gen(function* () {
          const labels = yield* sources.labels;
          const order = yield* sources.order;
          const off = yield* sources.off;
          const recorded = yield* library.cameras;
          const smalls = yield* go2rtc.smallStreams;

          const lists = yield* Effect.forEach(
            yield* sources.all,
            (source) => camerasOf(source, labels, off, recorded, smalls),
            { concurrency: "unbounded" },
          );

          // Ordered ones first, the rest after in their sources' order
          const placeOf = (camera: Camera) => {
            const at = order.indexOf(camera.id);

            return at === -1 ? order.length : at;
          };

          return lists.flat().toSorted((a, b) => placeOf(a) - placeOf(b));
        }),
      )
      .handle("recordings", ({ params, query }) =>
        library.list(cameraId(params.source, params.camera), query.date),
      )
      .handle(
        "video",
        Effect.fnUntraced(function* ({ params, query }) {
          // Local copies first, then the source for what isn't copied yet
          const frames = yield* library.video({
            camera: cameraId(params.source, params.camera),
            begin: query.begin,
            end: query.end,
            every: query.every,
            stream: query.stream,
          });

          const name = `${params.source}-${params.camera}_${query.begin.replaceAll(":", "-")}.mp4`;

          const disposition =
            query.download === "true" ? "attachment" : "inline";

          return HttpApiSchema.withHeaders({
            // Headers are already sent by the time anything fails, so a
            // failure ends the response early and is only logged
            body: toMp4(frames, query.speedUp ?? 1).pipe(
              Stream.tapError((error) =>
                Effect.logWarning(
                  `Recording ${query.begin} to ${query.end} stopped: ${error.message}`,
                ),
              ),
            ),
            headers: {
              "content-disposition": `${disposition}; filename="${name}"`,
            },
          });
        }),
      )
      .handle("still", ({ params }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) =>
            capability(found, found.stills, "still pictures"),
          ),
          Effect.flatMap((stills) =>
            stills.still(cameraId(params.source, params.camera)),
          ),
          // The picture's own type, which needn't be JPEG
          Effect.map((picture) =>
            HttpServerResponse.uint8Array(picture.data, {
              contentType: picture.contentType,
              headers: { "cache-control": "no-store" },
            }),
          ),
        ),
      )
      .handle("frame", ({ params, query }) =>
        pictures.frame(cameraId(params.source, params.camera), query).pipe(
          // A still keeps its own type, which needn't be JPEG
          Effect.map((picture) =>
            HttpServerResponse.uint8Array(picture.data, {
              contentType: picture.contentType,
              headers: { "cache-control": "no-store" },
            }),
          ),
        ),
      )
      .handle("ptz", ({ params }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) =>
            capability(found, found.ptz, "camera controls"),
          ),
          Effect.flatMap((ptz) =>
            ptz.state(cameraId(params.source, params.camera)),
          ),
        ),
      )
      .handle("steer", ({ params, payload }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) =>
            capability(found, found.ptz, "camera controls"),
          ),
          Effect.flatMap((ptz) =>
            ptz.send(cameraId(params.source, params.camera), payload),
          ),
        ),
      )
      .handle("picture", ({ params }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) =>
            capability(found, found.picture, "picture settings"),
          ),
          Effect.flatMap((picture) =>
            picture.state(cameraId(params.source, params.camera)),
          ),
        ),
      )
      .handle("adjust", ({ params, payload }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) =>
            capability(found, found.picture, "picture settings"),
          ),
          Effect.flatMap((picture) =>
            picture.send(cameraId(params.source, params.camera), payload),
          ),
        ),
      )
      .handle("light", ({ params }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) => capability(found, found.light, "light")),
          Effect.flatMap((light) =>
            light.state(cameraId(params.source, params.camera)),
          ),
        ),
      )
      .handle("setLight", ({ params, payload }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) => capability(found, found.light, "light")),
          Effect.flatMap((light) =>
            light.set(cameraId(params.source, params.camera), payload),
          ),
        ),
      )
      .handle("status", ({ params }) =>
        sources.find(params.source).pipe(
          Effect.flatMap((found) =>
            capability(found, found.status, "camera status"),
          ),
          Effect.flatMap((status) =>
            status.read(cameraId(params.source, params.camera)),
          ),
        ),
      );
  }),
);

const RecordingsHandlers = HttpApiBuilder.group(
  Api,
  "recordings",
  Effect.fn(function* (handlers) {
    const library = yield* Library;

    return handlers.handle("days", ({ query }) =>
      library.days(query.month, query.camera),
    );
  }),
);

const EventsHandlers = HttpApiBuilder.group(
  Api,
  "events",
  Effect.fn(function* (handlers) {
    const store = yield* EventStore;
    const search = yield* Search;
    const searchStore = yield* SearchStore;

    return handlers
      .handle("search", ({ query }) => search.find(query.q))
      .handle("picture", ({ params }) =>
        searchStore.still(params.id).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () =>
                Effect.fail(
                  new NoPicture({ message: "That picture is no longer kept." }),
                ),
              onSome: (data) =>
                Effect.succeed(
                  HttpServerResponse.uint8Array(data, {
                    contentType: "image/jpeg",
                    headers: { "cache-control": "private, max-age=86400" },
                  }),
                ),
            }),
          ),
        ),
      )
      .handle("recent", ({ query }) =>
        (query.date === undefined ? store.recent : store.day(query.date)).pipe(
          Effect.map((list) =>
            list.filter(
              (event) =>
                (query.camera === undefined || event.camera === query.camera) &&
                (query.kind === undefined || event.kind === query.kind),
            ),
          ),
        ),
      )
      .handle("live", () => Effect.succeed(store.live))
      .handle("active", () => store.active);
  }),
);

const SystemHandlers = HttpApiBuilder.group(Api, "system", (handlers) =>
  Effect.succeed(
    handlers.handle("health", () =>
      HttpMiddleware.withLoggerDisabled(Effect.void),
    ),
  ),
);

const ActivityHandlers = HttpApiBuilder.group(
  Api,
  "activity",
  Effect.fn(function* (handlers) {
    const jobs = yield* Jobs;
    const usage = yield* Usage;
    const log = yield* ActivityLog;

    // Pages poll these, so they stay out of the log like the health check
    return handlers
      .handle("jobs", () => HttpMiddleware.withLoggerDisabled(jobs.list))
      .handle("usage", () => HttpMiddleware.withLoggerDisabled(usage.report))
      .handle("log", ({ query }) =>
        HttpMiddleware.withLoggerDisabled(log.list(query)),
      );
  }),
);

const ReleasesHandlers = HttpApiBuilder.group(
  Api,
  "releases",
  Effect.fn(function* (handlers) {
    const releases = yield* Releases;

    return handlers.handle("list", () => releases.list);
  }),
);

/** The cookie a paired browser signs in with, for setting it. */
const sessionSecurity = HttpApiSecurity.apiKey({
  key: sessionCookie,
  in: "cookie",
});

const DevicesHandlers = HttpApiBuilder.group(
  Api,
  "devices",
  Effect.fn(function* (handlers) {
    const devices = yield* Devices;
    const alerts = yield* Alerts;
    const identity = yield* Identity;
    const rtsp = yield* Rtsp;

    const server = {
      id: identity.id,
      name: identity.name,
      version,
      rtsp: Option.getOrNull(rtsp.port),
    };

    return handlers
      .handle("server", () => Effect.succeed(server))
      .handle("pair", ({ payload }) =>
        Effect.gen(function* () {
          const { device, token } = yield* devices.pair(payload);

          if (payload.kind !== "browser") return { device, server, token };

          // A browser gets a cookie it can't read, rather than the token
          const request = yield* HttpServerRequest.HttpServerRequest;

          yield* HttpApiBuilder.securitySetCookie(
            sessionSecurity,
            token,
            cookieOptions(request),
          );

          return { device, server };
        }),
      )
      .handle("code", () => devices.code)
      .handle("list", () => devices.list)
      .handle("revoke", ({ params }) =>
        devices
          .revoke(params.id)
          .pipe(Effect.andThen(alerts.forget(params.id))),
      );
  }),
);

/** A backup as a file to save, under its own name. */
const asFile = (download: Download) =>
  HttpApiSchema.withHeaders({
    // Headers are already sent by the time anything fails, so a failure
    // ends the download early and is only logged
    body: download.data.pipe(
      Stream.tapError((error) =>
        Effect.logWarning(
          `The download of ${download.name} stopped: ${error.message}`,
        ),
      ),
    ),
    headers: {
      "content-disposition": `attachment; filename="${download.name}"`,
    },
  });

const BackupsHandlers = HttpApiBuilder.group(
  Api,
  "backups",
  Effect.fn(function* (handlers) {
    const backups = yield* Backups;

    return handlers
      .handle("list", () => backups.list)
      .handle("size", ({ payload }) => backups.size(payload))
      .handle("create", ({ payload }) =>
        backups.create(payload).pipe(Effect.map((name) => ({ name }))),
      )
      .handle("link", ({ payload }) =>
        backups
          .link(payload)
          .pipe(
            Effect.map((code) => ({ path: `api/backups/download/${code}` })),
          ),
      )
      .handle("download", ({ params }) =>
        backups.download(params.code).pipe(Effect.map(asFile)),
      )
      .handle("file", ({ params }) =>
        backups.file(params.name).pipe(Effect.map(asFile)),
      )
      .handle("remove", ({ params }) => backups.remove(params.name))
      .handle("restore", ({ params, payload }) =>
        backups.restore(params.name, {
          recordings: payload.recordings ?? "merge",
          passphrase: payload.passphrase,
        }),
      )
      .handle("upload", ({ headers, payload, query }) =>
        backups.upload(payload, {
          recordings: query.recordings ?? "merge",
          passphrase:
            headers[passphraseHeader] === undefined
              ? undefined
              : decodeURIComponent(headers[passphraseHeader]),
        }),
      );
  }),
);

const AlertsHandlers = HttpApiBuilder.group(
  Api,
  "alerts",
  Effect.fn(function* (handlers) {
    const alerts = yield* Alerts;
    const pictures = yield* AlertPictures;
    const devices = yield* Devices;

    const askedBy = HttpServerRequest.HttpServerRequest.pipe(
      Effect.flatMap(devices.askedBy),
    );

    return (
      handlers
        .handle("list", () => alerts.list)
        .handle("rules", ({ query }) => alerts.settings(query.client))
        .handle("save", ({ payload }) =>
          askedBy.pipe(
            Effect.flatMap((device) => alerts.save(payload, device)),
          ),
        )
        .handle("test", ({ payload }) => alerts.test(payload))
        // Each id is a new picture, so it keeps
        .handle("picture", ({ params }) =>
          pictures.read(params.id).pipe(
            Effect.map((data) =>
              HttpServerResponse.uint8Array(data, {
                contentType: "image/jpeg",
                headers: {
                  "cache-control": "private, max-age=86400, immutable",
                },
              }),
            ),
          ),
        )
    );
  }),
);

/** The API's routes, needing the `Sources`, `Attention`, `Devices`, `Alerts`, `AlertPictures`, `Identity`, `Jobs`, `Usage` and `Releases`. */
export const routes = HttpApiBuilder.layer(Api, {
  openapiPath: "/api/openapi.json",
}).pipe(
  Layer.provide([
    SourcesHandlers,
    AttentionHandlers,
    CamerasHandlers,
    RecordingsHandlers,
    EventsHandlers,
    SystemHandlers,
    ActivityHandlers,
    DevicesHandlers,
    AlertsHandlers,
    BackupsHandlers,
    ReleasesHandlers,
  ]),
);
