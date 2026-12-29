/**
 * The go2rtc process, which plays every camera live. Browsers can't play
 * RTSP, so the server runs go2rtc beside it with every source's live
 * streams, each camera's main and sub stream named from its id, and any
 * other view's, such as a second lens, named after it, and the
 * proxy passes it through under `/go2rtc/`. go2rtc reads its config once, so
 * it starts again whenever the streams change, such as after a save on the
 * Settings page or when a recorder logs in. The config holds the sources'
 * addresses, which can carry their logins, so it's written to a private
 * temporary file rather than passed on the command line, and go2rtc's own
 * logging is kept off. A stream a source reads itself, such as a camera's
 * over its own protocol for recording, reaches go2rtc over HTTP from a port
 * on this machine alone, with its main stream to fall back on. Once it's
 * running, each sub stream is read for a moment to see what it is, and an
 * H.264 one gets a copy marked at the level it needs, which go2rtc runs
 * ffmpeg for only while something plays it.
 *
 * @module
 */
import { BunHttpServer } from "@effect/platform-bun";
import type {
  CameraId,
  CameraView,
  LiveFeed,
  LiveStreams,
  Source,
  SourceUnavailable,
} from "@timmo001/kestrel-core";
import {
  Config,
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  Redacted,
  Ref,
  Schedule,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { NetAddress } from "effect/net";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Sources } from "../Sources.ts";
import { copySource, type Marking, markingOf, templates } from "./Level.ts";
import { basePath } from "./Proxy.ts";

const restart = Schedule.min([
  Schedule.exponential(Duration.seconds(1)),
  Schedule.spaced(Duration.seconds(30)),
]);

/** How often the sources' streams are read again, since a source doesn't say when it's ready. */
const checkEvery = Duration.seconds(5);

/**
 * How long go2rtc first waits for the sources still connecting, and how
 * often it asks them meanwhile, so it starts with their streams rather than
 * starting again a few seconds later and cutting off what's playing.
 */
const firstWait = Duration.seconds(8);
const firstAskEvery = Duration.millis(500);

/** How long a sub stream has to show what it is, and how often one that didn't, such as a camera that's off, is asked again. */
const lookFor = Duration.seconds(30);

const lookAgain = Schedule.min([
  Schedule.exponential(Duration.seconds(30)),
  Schedule.spaced(Duration.minutes(10)),
]);

/** A camera's main go2rtc stream name, such as `swann_3`. */
export const mainStream = (camera: CameraId) => camera.replace("/", "_");

/** The sub streams found to be H.264, each with a copy for smart displays. */
export type SmallStreams = ReadonlySet<string>;

const smallOf = (sub: string) => `${sub}_small`;

const subAndSmall = (main: string, has: boolean, smalls: SmallStreams) => {
  const sub = has ? `${main}_sub` : null;

  return sub !== null && smalls.has(sub)
    ? { sub, small: smallOf(sub) }
    : { sub };
};

/**
 * A camera's go2rtc stream names, such as `swann_3` and `swann_3_sub`, and
 * how to draw its sub stream.
 */
export const streamNames = (
  feed: LiveFeed,
  smalls: SmallStreams = new Set(),
): LiveStreams => {
  const main = mainStream(feed.camera);

  return {
    main,
    ...subAndSmall(main, feed.sub !== null, smalls),
    subRatio: feed.subRatio ?? null,
    sound: feed.sound === true,
    slowStart: feed.slowStart === true,
  };
};

/**
 * A camera's views, for one with other pictures, with their go2rtc stream
 * names, such as `reolink-hub_1_telephoto`; empty for a camera with one.
 */
export const viewsOf = (
  feed: LiveFeed,
  smalls: SmallStreams = new Set(),
): Array<CameraView> =>
  feed.others === undefined || feed.others.length === 0
    ? []
    : [
        {
          key: "main",
          name: feed.view?.name ?? "Main",
          live: streamNames(feed, smalls),
          zoom: feed.view?.zoom ?? false,
        },
        ...feed.others.map((other) => {
          const main = `${mainStream(feed.camera)}_${other.key}`;

          return {
            key: other.key,
            name: other.name,
            live: {
              main,
              ...subAndSmall(main, other.sub !== null, smalls),
              subRatio: null,
              sound: feed.sound === true,
              slowStart: feed.slowStart === true,
            },
            zoom: other.zoom,
          };
        }),
      ];

/** The go2rtc stream a camera is recorded from, for one whose source reads it itself, such as `reolink-hub_1_record`. */
export const recordStream = (camera: CameraId) =>
  `${mainStream(camera)}_record`;

/**
 * Where a camera's sub stream is read from. Where the source reads it itself,
 * the order and the `#media` filters matter: go2rtc takes a track one source
 * lacks from the next, so the sound comes from the main stream, and the RTSP
 * sub stream only stands in for the picture.
 */
const subSources = (
  feed: LiveFeed,
  sub: Redacted.Redacted,
  name: string,
  own: (name: string) => string,
) =>
  feed.ownSub === undefined
    ? Redacted.value(sub)
    : [
        own(name),
        ...(feed.sound === true
          ? [`${Redacted.value(feed.main)}#media=audio`]
          : []),
        `${Redacted.value(sub)}#media=video`,
      ];

/**
 * Each of a camera's go2rtc streams, by name, with where it's read from: one
 * address, or several that go2rtc tries in turn. `own` is where the server
 * hands over a stream the source reads itself.
 */
export const streamsOf = (feed: LiveFeed, own: (name: string) => string) => {
  const names = streamNames(feed);

  const others = (feed.others ?? []).flatMap((other) => {
    const main = `${names.main}_${other.key}`;

    return other.sub === null
      ? [[main, Redacted.value(other.main)] as const]
      : [
          [main, Redacted.value(other.main)] as const,
          [`${main}_sub`, Redacted.value(other.sub)] as const,
        ];
  });

  const record = recordStream(feed.camera);

  return [
    [names.main, Redacted.value(feed.main)] as const,
    ...(feed.sub === null
      ? []
      : [
          [
            `${names.main}_sub`,
            subSources(feed, feed.sub, `${names.main}_sub`, own),
          ] as const,
        ]),
    ...others,
    // The source's own stream first, then its main stream should that fail
    ...(feed.record === undefined
      ? []
      : [[record, [own(record), Redacted.value(feed.main)]] as const]),
  ];
};

/**
 * The streams of every source. One that isn't ready keeps the streams it last
 * had, so a source that restarts after a save, such as a recorder logging in
 * again, doesn't drop every live player while it does; one that's never been
 * ready has none.
 */
const feedsOf = (
  all: ReadonlyArray<Source>,
  lastKnown: Map<string, ReadonlyArray<LiveFeed>>,
) =>
  Effect.forEach(
    all,
    (source) =>
      source.live.pipe(
        Effect.tap((feeds) =>
          Effect.sync(() => lastKnown.set(source.id, feeds)),
        ),
        Effect.orElseSucceed(() => lastKnown.get(source.id) ?? []),
      ),
    { concurrency: "unbounded" },
  ).pipe(Effect.map((lists) => lists.flat()));

export class Go2rtc extends Context.Service<
  Go2rtc,
  {
    /** The port go2rtc listens on, on 127.0.0.1. */
    readonly port: number;
    /** The port go2rtc's RTSP server listens on, on 127.0.0.1. */
    readonly rtspPort: number;
    /**
     * The go2rtc stream to record a camera from: the one its source reads
     * itself where it has one, otherwise its main stream.
     */
    readonly recordFrom: (camera: CameraId) => Effect.Effect<string>;
    /**
     * The go2rtc stream to detect on for a camera: its sub stream when that's
     * asked for and it has one, otherwise its main stream.
     */
    readonly detectFrom: (
      camera: CameraId,
      stream: "sub" | "main",
    ) => Effect.Effect<string>;
    /**
     * The cameras with a sub stream, now and each time that changes, such as
     * when a source connects after go2rtc started, so a stream picked from
     * `detectFrom` can be picked again.
     */
    readonly subStreams: Stream.Stream<ReadonlySet<CameraId>>;
    /** The sub streams found to be H.264 so far, each with a copy for smart displays. */
    readonly smallStreams: Effect.Effect<SmallStreams>;
  }
>()("@timmo001/kestrel-server/Go2rtc") {
  static readonly layer = Layer.effect(
    Go2rtc,
    Effect.gen(function* () {
      const sources = yield* Sources;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const binary = yield* Config.String("KESTREL_GO2RTC").pipe(
        Config.withDefault("go2rtc"),
      );

      const port = yield* Config.Int("KESTREL_GO2RTC_PORT").pipe(
        Config.withDefault(1984),
      );

      const rtspPort = yield* Config.Int("KESTREL_GO2RTC_RTSP_PORT").pipe(
        Config.withDefault(port + 1),
      );

      const ffmpeg = yield* Config.String("KESTREL_FFMPEG").pipe(
        Config.withDefault("ffmpeg"),
      );

      /** The streams sources read themselves, by go2rtc stream name. */
      const owned = new Map<
        string,
        Stream.Stream<Uint8Array, SourceUnavailable>
      >();

      /** The cameras with a sub stream. */
      const withSub = new Set<CameraId>();

      /** The same, each time it changes, for whatever picks a stream once. */
      const subs = yield* SubscriptionRef.make<ReadonlySet<CameraId>>(
        new Set(),
      );

      /** Done once go2rtc first serves the streams. */
      const serving = yield* Deferred.make<void>();

      // go2rtc reads them over HTTP from a port of their own on this machine
      // alone, under a path made afresh each run, so nothing else on it can
      const handOver = yield* BunHttpServer.make({
        hostname: "127.0.0.1",
        port: 0,
        gracefulShutdownTimeout: Duration.seconds(1),
      });

      const secret = crypto.randomUUID();

      yield* handOver.serve(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const route = new URL(request.url, "http://kestrel").pathname;
          const [, key, name] = route.split("/");
          const stream = name === undefined ? undefined : owned.get(name);

          return key !== secret || stream === undefined
            ? HttpServerResponse.empty({ status: 404 })
            : HttpServerResponse.stream(stream, {
                contentType: "application/octet-stream",
              });
        }),
      );

      const handOverPort = NetAddress.isInetAddress(handOver.address)
        ? handOver.address.port
        : 0;

      const own = (name: string) =>
        `http://127.0.0.1:${handOverPort}/${secret}/${name}`;

      // JSON is valid YAML, which is what go2rtc reads.
      const configFor = (feeds: ReadonlyArray<LiveFeed>) =>
        JSON.stringify({
          log: { level: "error" },
          // Only the server reaches it, under the same path it serves it on
          api: { listen: `127.0.0.1:${port}`, base_path: basePath },
          // Its ffmpeg and exec sources, such as a stream it transcodes,
          // hand their output back through its RTSP server, so that stays
          // on, where only this machine reaches it
          rtsp: { listen: `127.0.0.1:${rtspPort}` },
          // The ffmpeg the server records with, for streams it copies
          ffmpeg: { bin: ffmpeg, ...templates },
          streams: Object.fromEntries(
            feeds.flatMap((feed) => streamsOf(feed, own)),
          ),
        });

      /** What each sub stream was found to be, and the address it was read from. */
      const found = new Map<string, { from: string; marking: Marking }>();

      const smalls = yield* Ref.make<SmallStreams>(new Set());

      // One at a time, so a recorder isn't asked for every camera at once
      const looking = yield* Semaphore.make(1);

      /** Reads a moment of a sub stream through go2rtc, to see what it is. */
      const look = (name: string) =>
        spawner
          .string(
            ChildProcess.make(
              ffmpeg,
              [
                "-hide_banner",
                "-nostdin",
                "-rtsp_transport",
                "tcp",
                "-i",
                `rtsp://127.0.0.1:${rtspPort}/${name}?video`,
                "-map",
                "0:v:0",
                "-c",
                "copy",
                "-bsf:v",
                "trace_headers",
                "-frames:v",
                "1",
                "-f",
                "null",
                "-",
              ],
              { stdin: "ignore" },
            ),
            { includeStderr: true },
          )
          .pipe(
            Effect.timeout(lookFor),
            looking.withPermits(1),
            Effect.map(markingOf),
            Effect.filterOrFail((marking) => marking !== undefined),
          );

      /**
       * Gives a sub stream its copy for smart displays, added to the running
       * go2rtc so what's playing isn't cut off.
       */
      const addSmall = (name: string, from: string) =>
        Effect.gen(function* () {
          const before = found.get(name);

          const marking =
            before?.from === from
              ? before.marking
              : yield* look(name).pipe(Effect.retry(lookAgain));

          found.set(name, { from, marking });

          if (marking === null) return;

          const query = new URLSearchParams({
            name: smallOf(name),
            src: copySource(name, marking.level),
          });

          const added = yield* Effect.tryPromise(() =>
            fetch(`http://127.0.0.1:${port}${basePath}/api/streams?${query}`, {
              method: "PATCH",
            }),
          );

          if (!added.ok) {
            return yield* Effect.fail(
              `go2rtc didn't add ${smallOf(name)}: ${added.status}`,
            );
          }

          yield* Ref.update(smalls, (all) => new Set(all).add(name));
        }).pipe(Effect.catch((error) => Effect.logWarning(String(error))));

      const lastKnown = new Map<string, ReadonlyArray<LiveFeed>>();

      const settled = yield* Ref.make(false);

      /**
       * The first time only, waits a little for each source to have its
       * streams; one that's off, such as a printer, holds it up no longer
       * than `firstWait`.
       */
      const settle = (all: ReadonlyArray<Source>) =>
        Effect.gen(function* () {
          if (yield* Ref.getAndSet(settled, true)) return;

          yield* Effect.forEach(
            all,
            (source) =>
              source.live.pipe(
                Effect.retry(Schedule.spaced(firstAskEvery)),
                Effect.timeout(firstWait),
                Effect.ignore,
              ),
            { concurrency: "unbounded", discard: true },
          );
        });

      /** go2rtc's config each time the streams change. */
      const configs = sources.changes.pipe(
        Stream.switchMap((all) =>
          Stream.fromEffect(settle(all)).pipe(
            Stream.flatMap(() =>
              Stream.fromEffectSchedule(
                feedsOf(all, lastKnown),
                Schedule.spaced(checkEvery),
              ),
            ),
          ),
        ),
        Stream.tap((feeds) =>
          Effect.gen(function* () {
            owned.clear();
            withSub.clear();

            for (const feed of feeds) {
              if (feed.sub !== null) withSub.add(feed.camera);

              if (feed.ownSub !== undefined) {
                owned.set(`${mainStream(feed.camera)}_sub`, feed.ownSub);
              }

              if (feed.record !== undefined) {
                owned.set(recordStream(feed.camera), feed.record);
              }
            }

            const before = yield* SubscriptionRef.get(subs);

            if (
              before.size !== withSub.size ||
              [...withSub].some((camera) => !before.has(camera))
            ) {
              yield* SubscriptionRef.set(subs, new Set(withSub));
            }
          }),
        ),
        Stream.map((feeds) => ({
          cameras: feeds.length,
          config: configFor(feeds),
          subs: feeds
            .flatMap((feed) => streamsOf(feed, own))
            .filter(([name]) => name.endsWith("_sub"))
            .map(([name, from]) => [name, JSON.stringify(from)] as const),
        })),
        Stream.changesWith((a, b) => a.config === b.config),
      );

      /** Runs go2rtc with one config until it exits, starting it again when it does. */
      const run = (
        cameras: number,
        config: string,
        subs: ReadonlyArray<readonly [name: string, from: string]>,
      ) =>
        Effect.scoped(
          Effect.gen(function* () {
            const directory = yield* fs.makeTempDirectoryScoped({
              prefix: "kestrel-",
            });

            const file = path.join(directory, "go2rtc.yaml");

            yield* fs.writeFileString(file, config, { mode: 0o600 });

            const handle = yield* spawner.spawn(
              ChildProcess.make(binary, ["-config", file], {
                // In the server's own process group, so a supervisor that
                // stops the group, such as Pitchfork, stops go2rtc with it
                detached: false,
                stdin: "ignore",
                stdout: "ignore",
                stderr: "ignore",
              }),
            );

            // go2rtc reads its config once, so it goes as soon as go2rtc
            // answers: the login it holds isn't left on disk even if the
            // server is killed without its cleanup.
            yield* Effect.tryPromise(() =>
              fetch(`http://127.0.0.1:${port}${basePath}/api`),
            ).pipe(
              Effect.retry(
                Schedule.spaced(Duration.millis(200)).pipe(
                  Schedule.upTo({ duration: Duration.seconds(10) }),
                ),
              ),
              Effect.ignore,
            );

            yield* fs.remove(file).pipe(Effect.ignore);

            yield* Effect.logInfo(
              `go2rtc is serving ${cameras} cameras on port ${port}`,
            );

            yield* Deferred.succeed(serving, undefined);

            // One whose address changed may be something else now
            yield* Ref.update(
              smalls,
              (all) =>
                new Set(
                  [...all].filter((name) =>
                    subs.some(
                      ([sub, from]) =>
                        sub === name && found.get(name)?.from === from,
                    ),
                  ),
                ),
            );

            yield* Effect.forEach(
              subs,
              ([name, from]) => addSmall(name, from),
              {
                concurrency: "unbounded",
                discard: true,
              },
            ).pipe(Effect.forkScoped);

            const code = yield* handle.exitCode;

            return yield* Effect.fail(`go2rtc exited with code ${code}`);
          }),
        ).pipe(
          Effect.tapError((error) => Effect.logWarning(String(error))),
          Effect.retry(restart),
        );

      // A new config stops the go2rtc running the last one first
      yield* configs.pipe(
        Stream.switchMap(({ cameras, config, subs }) =>
          Stream.fromEffect(run(cameras, config, subs)),
        ),
        Stream.runDrain,
        Effect.forkScoped,
      );

      return Go2rtc.of({
        port,
        rtspPort,
        // Not before go2rtc has its first config, so a camera isn't recorded
        // from its main stream only for want of knowing it has its own
        recordFrom: (camera) =>
          Deferred.await(serving).pipe(
            Effect.timeout(Duration.seconds(30)),
            Effect.ignore,
            Effect.map(() =>
              owned.has(recordStream(camera))
                ? recordStream(camera)
                : mainStream(camera),
            ),
          ),
        detectFrom: (camera, stream) =>
          Deferred.await(serving).pipe(
            Effect.timeout(Duration.seconds(30)),
            Effect.ignore,
            Effect.map(() =>
              stream === "sub" && withSub.has(camera)
                ? `${mainStream(camera)}_sub`
                : mainStream(camera),
            ),
          ),
        subStreams: SubscriptionRef.changes(subs),
        smallStreams: Ref.get(smalls),
      });
    }),
  );
}
