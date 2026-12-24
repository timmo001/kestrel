/**
 * The HTTP server: the API's routes, go2rtc under `/go2rtc/`, the push
 * contract and the built web client, over plain HTTP, with the sources
 * behind them. Everything but the page's files and pairing needs a paired
 * device.
 *
 * @module
 */
import { BunHttpServer } from "@effect/platform-bun";
import {
  Config,
  Context,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { fileOptions, versionMismatch } from "@timmo001/groundwork-pwa/server";
import {
  mismatchMessage,
  version,
  versionHeader,
} from "@timmo001/kestrel-core";
import { PicturesOnly, Unpaired, VersionMismatch } from "./Api.ts";
import { ActivityLog } from "./ActivityLog.ts";
import { AlertPictures } from "./AlertPictures.ts";
import { Pictures } from "./Pictures.ts";
import { Alerts } from "./Alerts.ts";
import { EventStore } from "./EventStore.ts";
import * as Announce from "./Announce.ts";
import { Attention } from "./Attention.ts";
import { Backups } from "./Backups.ts";
import * as Restore from "./backup/Restore.ts";
import * as Detector from "./Detector.ts";
import { Devices, tokenOf } from "./Devices.ts";
import { Go2rtc } from "./go2rtc/Go2rtc.ts";
import * as Proxy from "./go2rtc/Proxy.ts";
import { Rtsp } from "./go2rtc/Rtsp.ts";
import { routes } from "./Handlers.ts";
import { Identity, loopback } from "./Identity.ts";
import { Jobs } from "./Jobs.ts";
import { Library } from "./Library.ts";
import { Push } from "./Push.ts";
import * as Recording from "./Recording.ts";
import { Releases } from "./Releases.ts";
import { Search } from "./Search.ts";
import { SearchStore } from "./SearchStore.ts";
import { Restart } from "./Restart.ts";
import { Sources } from "./Sources.ts";
import * as Supervisor from "./Supervisor.ts";
import * as Sync from "./Sync.ts";
import { Uploads } from "./Uploads.ts";
import { Usage } from "./Usage.ts";

/** Home Assistant's ingress path, as the Supervisor sends it in `X-Ingress-Path`. */
const ingressPath = /^\/api\/hassio_ingress\/[\w-]+$/;

/** The page's `<base>` as the build writes it. */
const rootBase = '<base href="/" />';

/** The Home Assistant app's options file, as the Supervisor writes it. */
const decodeAppOptions = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ hide_sidebar: Schema.optional(Schema.Boolean) }),
  ),
);

/**
 * The built web client from `directory`. A path outside the API that names a
 * file gets that file, and any other gets the page, which the service worker
 * and the page's own links work from. Under Home Assistant's ingress, the
 * page's `<base>` is its ingress path, so its links and calls stay under it,
 * and a meta tag tells it whether to hide Home Assistant's sidebar, from the
 * app's `hide_sidebar` option, which is on unless it's turned off.
 */
const webClient = (
  directory: string,
  options: {
    readonly ingress: boolean;
    readonly appOptions?: string | undefined;
  },
) =>
  HttpRouter.add("GET", "/*", (request) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const pathname = new URL(request.url, "http://localhost").pathname;

      if (pathname === "/api" || pathname.startsWith("/api/")) {
        return HttpServerResponse.empty({ status: 404 });
      }

      const file = path.join(directory, path.normalize(pathname));

      const isFile =
        file.startsWith(`${directory}${path.sep}`) &&
        (yield* fs.stat(file).pipe(
          Effect.map((info) => info.type === "File"),
          Effect.orElseSucceed(() => false),
        ));

      const page = path.join(directory, "index.html");
      const prefix = request.headers["x-ingress-path"];

      if (
        options.ingress &&
        (!isFile || file === page) &&
        prefix !== undefined &&
        ingressPath.test(prefix)
      ) {
        const html = yield* fs.readFileString(page);

        const hideSidebar =
          options.appOptions === undefined ||
          (yield* fs.readFileString(options.appOptions).pipe(
            Effect.map((text) =>
              Option.match(decodeAppOptions(text), {
                onNone: () => true,
                onSome: (app) => app.hide_sidebar !== false,
              }),
            ),
            Effect.orElseSucceed(() => true),
          ));

        return HttpServerResponse.html(
          html.replace(
            rootBase,
            `<base href="${prefix}/" /><meta name="kestrel-home-assistant-sidebar" content="${hideSidebar ? "hide" : "show"}" />`,
          ),
        ).pipe(HttpServerResponse.setHeader("cache-control", "no-cache"));
      }

      // Groundwork's cache headers: a file with a content hash in its name is
      // kept, and every other one is checked with the browser each time, by
      // ETag, so a new build reaches the page and its service worker at once
      const served = isFile ? file : page;
      const { headers } = fileOptions(path.relative(directory, served));

      return yield* HttpServerResponse.file(served).pipe(
        Effect.map(HttpServerResponse.setHeaders(headers)),
      );
    }).pipe(
      Effect.catch(() =>
        Effect.succeed(
          HttpServerResponse.text(
            "The web client isn't built. Run `mise run build`.",
            { status: 503 },
          ),
        ),
      ),
    ),
  );

export interface ServeOptions {
  readonly hostname: string;
  readonly port: number;
  /** Where the built web client is. */
  readonly web: string;
  /**
   * The port Home Assistant's ingress reaches the page on, for the app. It
   * only answers the Supervisor, and needs no pairing, since Home Assistant
   * has already signed the user in.
   */
  readonly ingressPort?: number | undefined;
  /** The address ingress requests come from: the Supervisor's by default. */
  readonly ingressFrom?: string | undefined;
  /**
   * The Home Assistant app's options file, for its `hide_sidebar` option on
   * the ingress page.
   */
  readonly appOptions?: string | undefined;
}

/** The Supervisor's address, the only one the ingress port answers by default. */
const supervisor = "172.30.32.2";

/** Answers only `from` on the ingress port, refusing everyone else. */
const ingressGuard =
  (from: string) =>
  <E, R>(
    httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ) =>
    Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
      Option.exists(
        request.remoteAddress,
        (remote) => remote === from || remote === `::ffff:${from}`,
      )
        ? httpEffect
        : Effect.succeed(HttpServerResponse.empty({ status: 403 })),
    );

/** go2rtc under `/go2rtc/`, at the port the `Go2rtc` service runs it on. */
const go2rtc = Layer.unwrap(
  Effect.gen(function* () {
    return Proxy.routes((yield* Go2rtc).port);
  }),
);

/** The push contract's routes, from the `Push` service. */
const push = Layer.unwrap(
  Effect.gen(function* () {
    return (yield* Push).routes;
  }),
);

/**
 * The paths that need a paired device: the API, go2rtc and push. The router
 * also gives `/go2rtc/*` the bare `/go2rtc`, and ends a path at `;` or `#`.
 */
const guarded = (path: string) =>
  /^\/(?:api|go2rtc|push)(?:[/;#]|$)/.test(path);

/**
 * A path as the router, or go2rtc behind it, may read it: encoded characters
 * read, doubled slashes as one and in either case. What needs a paired device
 * is decided on this, so writing a path another way doesn't get past it. What's
 * let through without one, or for a device that can only see pictures, must be
 * written exactly.
 */
const readPath = (path: string) =>
  path
    .replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\/{2,}/g, "/")
    .toLowerCase();

/** The paths open to anyone, so a device can find the server and pair. */
const open = new Set([
  "/api/health",
  "/api/devices/server",
  "/api/devices/pair",
]);

/**
 * What a device that can only see pictures may read. An allow list: a route
 * added later is refused until it's added here.
 */
const pictureRoutes = [
  /^\/api\/cameras$/,
  /^\/api\/cameras\/[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*\/(?:frame|still)$/,
];

const onlyPictures = HttpServerResponse.jsonUnsafe(
  Schema.encodeSync(PicturesOnly)(
    new PicturesOnly({ message: "This device can only see pictures" }),
  ),
  { status: 403 },
);

const unpaired = HttpServerResponse.jsonUnsafe(
  Schema.encodeSync(Unpaired)(
    new Unpaired({ message: "Pair this device with the server first" }),
  ),
  { status: 401 },
);

/** The paths open to any version, so a client can always learn the server's. */
const anyVersion = ["/api/health", "/api/devices/server"];

// Groundwork decides, and the body keeps Kestrel's own message, which says
// which side to update and how
const mismatched = (client: string) =>
  HttpServerResponse.jsonUnsafe(
    Schema.encodeSync(VersionMismatch)(
      new VersionMismatch({
        message: mismatchMessage({
          client,
          server: version,
          what: "This client",
          where: "this address",
        }),
        server: version,
        client,
      }),
    ),
    { status: 426 },
  );

/**
 * Lets a request through to the API, go2rtc or push only from a paired
 * device, by its bearer token or its browser's cookie, and only from a client
 * of the server's own version where it says its version. The page's own
 * files stay open, so a browser that isn't paired can load the pairing page.
 *
 * With `trustLoopback`, set only while the server listens on this machine
 * alone, a request from this machine needs nothing. Once it listens on the
 * network, a request from this machine needs a token too, since other
 * users, or apps sharing the host's network, would reach it that way.
 *
 * A device paired to only see pictures reads the `pictureRoutes`, and is
 * refused everything else that needs a paired device.
 */
export const signIn =
  (options: { readonly trustLoopback: boolean }) =>
  <E, R>(
    httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      // As sent, not through `URL`, which reads `//api/…` as a host named api
      const sent = request.url.split("?", 1)[0] ?? "";
      const path = readPath(sent);

      // A video, events stream or socket can't send a header, so only a
      // client that says its version is held to it
      const client = request.headers[versionHeader];

      if (
        client !== undefined &&
        versionMismatch(
          { app: "kestrel", version, anyVersion, guards: guarded },
          path,
          client,
        ) !== undefined
      ) {
        return mismatched(client);
      }

      if (
        !guarded(path) ||
        open.has(sent) ||
        (options.trustLoopback &&
          Option.exists(request.remoteAddress, (remote) =>
            loopback.has(remote),
          ))
      ) {
        return yield* httpEffect;
      }

      const token = tokenOf(request);
      const devices = yield* Devices;

      const signedIn =
        token === undefined
          ? Option.none()
          : yield* devices.authenticate(token);

      if (Option.isNone(signedIn)) return unpaired;

      if (
        signedIn.value.scope === "pictures" &&
        !(
          (request.method === "GET" || request.method === "HEAD") &&
          pictureRoutes.some((route) => route.test(sent))
        )
      ) {
        return onlyPictures;
      }

      return yield* httpEffect;
    });

/**
 * The server's settings from the environment: `KESTREL_HOST`, all addresses
 * (`::`) by default, so other devices reach it once paired; `KESTREL_PORT`
 * or `PORT`, 7380 by default; `KESTREL_WEB`, the built web client,
 * `packages/web/dist` beside this package by default; and for the Home
 * Assistant app, `KESTREL_INGRESS_PORT`, with `KESTREL_INGRESS_FROM` for
 * where ingress comes from, the Supervisor by default, and
 * `KESTREL_APP_OPTIONS` for the app's options file.
 */
export const optionsFromEnvironment = Effect.gen(function* () {
  const path = yield* Path.Path;

  const hostname = yield* Config.String("KESTREL_HOST").pipe(
    Config.withDefault("::"),
  );

  // PORT is what Pitchfork hands its daemons
  const port = yield* Config.Int("KESTREL_PORT").pipe(
    Config.orElse(() => Config.Int("PORT")),
    Config.withDefault(7380),
  );

  const web = yield* Config.String("KESTREL_WEB").pipe(
    Config.withDefault(path.resolve(import.meta.dir, "../../web/dist")),
  );

  // Set by the Home Assistant app
  const ingressPort = yield* Config.option(Config.Int("KESTREL_INGRESS_PORT"));

  const ingressFrom = yield* Config.option(
    Config.String("KESTREL_INGRESS_FROM"),
  );

  const appOptions = yield* Config.option(Config.String("KESTREL_APP_OPTIONS"));

  return {
    hostname,
    port,
    web,
    ingressPort: Option.getOrUndefined(ingressPort),
    ingressFrom: Option.getOrUndefined(ingressFrom),
    appOptions: Option.getOrUndefined(appOptions),
  } satisfies ServeOptions;
});

const gracefulShutdownTimeout = "2 seconds";

/** The largest request Bun takes, 1 TiB, so a backup with its recordings can be uploaded to restore. */
const maxRequestBodySize = 2 ** 40;

/**
 * Serves the API and the web client over plain HTTP, with the sources behind
 * it. The sources stay in what it provides, for a host in the same process
 * to read without going through HTTP. It needs a
 * way to restart; `run` gives it one.
 */
export const layer = (options: ServeOptions) =>
  Layer.mergeAll(
    HttpRouter.serve(
      Layer.mergeAll(
        routes,
        go2rtc,
        push,
        webClient(options.web, { ingress: false }),
      ),
      { middleware: signIn({ trustLoopback: loopback.has(options.hostname) }) },
    ).pipe(
      Layer.provide(
        BunHttpServer.layer({
          hostname: options.hostname,
          port: options.port,
          // The page's live events and go2rtc's sockets never finish, so the
          // default 20 seconds for open requests held up every stop with a
          // page open
          gracefulShutdownTimeout,
          maxRequestBodySize,
        }),
      ),
    ),
    options.ingressPort === undefined
      ? Layer.empty
      : HttpRouter.serve(
          Layer.mergeAll(
            routes,
            go2rtc,
            push,
            webClient(options.web, {
              ingress: true,
              appOptions: options.appOptions,
            }),
          ),
          { middleware: ingressGuard(options.ingressFrom ?? supervisor) },
        ).pipe(
          Layer.provide(
            BunHttpServer.layer({
              hostname: options.hostname,
              port: options.ingressPort,
              gracefulShutdownTimeout,
              maxRequestBodySize,
            }),
          ),
        ),
  ).pipe(
    Layer.merge(Recording.layer),
    Layer.merge(Detector.layer),
    Layer.merge(Sync.layer),
    Layer.merge(Announce.layer(options)),
    Layer.merge(Supervisor.layer(options)),
    Layer.provideMerge(Backups.layer),
    Layer.provide(
      Alerts.layer.pipe(
        Layer.provideMerge(AlertPictures.layer),
        Layer.provideMerge(Pictures.layer),
      ),
    ),
    Layer.provide(
      Rtsp.layer({
        hostname: options.hostname,
        port: options.port,
        ingressPort: options.ingressPort,
      }),
    ),
    Layer.provide(Search.layer),
    Layer.provide([
      Go2rtc.layer,
      Attention.layer,
      EventStore.layer,
      SearchStore.layer,
      Library.layer,
      Jobs.layer,
      Usage.layer,
      Uploads.layer,
      Releases.layer.pipe(Layer.provide(FetchHttpClient.layer)),
    ]),
    Layer.provide(Push.layer),
    Layer.provide(ActivityLog.layer),
    // One `Devices` for the routes and the sign-in check, so a code made by
    // one is known to the other
    Layer.provide(Devices.layer),
    Layer.provide(Identity.layer(options)),
    // Last, so the routes and go2rtc share one connection to each source.
    Layer.provideMerge(Sources.layer),
  );

/**
 * Runs the server until it's stopped, putting a staged restore in place
 * before each start. When asked to restart, such as by a restore, it stops
 * everything and starts again in this process, telling `started` each time
 * it's up, with the sources it runs.
 */
export const run = (
  options: ServeOptions,
  started: (sources: Sources["Service"]) => Effect.Effect<void> = () =>
    Effect.void,
) =>
  Effect.gen(function* () {
    while (true) {
      yield* Restore.applyPending;

      const restarting = yield* Deferred.make<void>();

      const restart = Layer.succeed(
        Restart,
        Restart.of({
          request: Deferred.succeed(restarting, undefined).pipe(Effect.asVoid),
        }),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(
            layer(options).pipe(Layer.provide(restart)),
          );

          // Added after the layers, so it runs before they close
          yield* Effect.addFinalizer(
            () => Context.get(context, Backups).stopping,
          );
          yield* started(Context.get(context, Sources));
          yield* Deferred.await(restarting);
          // So the request that asked gets its answer first
          yield* Effect.sleep("1 second");
          yield* Effect.logInfo("Restarting the server");
        }),
      );
    }
  });

/**
 * The server as `kestrel serve` and `mise run serve:server` run it, set from
 * the environment (see `optionsFromEnvironment`).
 */
export const fromEnvironment = optionsFromEnvironment.pipe(
  Effect.flatMap((options) => run(options)),
);
