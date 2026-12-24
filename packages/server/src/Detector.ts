/**
 * Kestrel's own detection (timmo001/kestrel#38): runs the detector, a Node
 * program (`packages/detect`), while any camera has detection on, with the
 * cameras to watch, each read from go2rtc on this machine, so the camera
 * serves one connection however many watch it. A save sends it the cameras
 * again rather than starting it again, and each source's own motion is
 * passed on, so it looks then too. What it finds is kept and passed on as
 * events, `by` Kestrel, parcels among them (timmo001/kestrel#40), and how
 * it's getting on is the `detect` job. Its models and OpenVINO download the
 * first time it's needed (see `Models.ts`). While search is on, the picture
 * and embedding of each of its finds are kept (see `SearchStore.ts`), and a
 * find a camera reports itself has the detector embed a whole picture of it.
 *
 * @module
 */
import {
  cameraParts,
  type CameraDetection,
  type CameraEvent,
} from "@timmo001/kestrel-core";
import type * as Protocol from "@timmo001/kestrel-detect/protocol";
import {
  Clock,
  Config,
  Duration,
  Effect,
  Layer,
  Option,
  Path,
  Queue,
  Schedule,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { Job } from "./Api.ts";
import { EventStore } from "./EventStore.ts";
import { Go2rtc } from "./go2rtc/Go2rtc.ts";
import { Jobs } from "./Jobs.ts";
import { detectorFiles } from "./Models.ts";
import { Pictures } from "./Pictures.ts";
import { floatsOf, SearchStore, type NewFind } from "./SearchStore.ts";
import { Sources } from "./Sources.ts";

const restart = Schedule.min([
  Schedule.exponential(Duration.seconds(5)),
  Schedule.spaced(Duration.minutes(5)),
]);

const Label = Schema.Literals(["person", "vehicle", "animal"]);

const isLabel = Schema.is(Label);

const Box = Schema.Tuple([
  Schema.Number,
  Schema.Number,
  Schema.Number,
  Schema.Number,
]);

/** What the detector writes, checked against the types it writes from. */
const Outgoing: Schema.Codec<Protocol.Outgoing> = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready"), device: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("found"),
    camera: Schema.String,
    id: Schema.Number,
    label: Label,
    zone: Schema.NullOr(Schema.String),
    box: Box,
    score: Schema.Number,
    active: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("parcel"),
    camera: Schema.String,
    id: Schema.Number,
    zone: Schema.NullOr(Schema.String),
    score: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("kept"),
    camera: Schema.String,
    id: Schema.Number,
    label: Schema.Literals([...Label.literals, "parcel"]),
    zone: Schema.NullOr(Schema.String),
    box: Box,
    score: Schema.Number,
    at: Schema.String,
    image: Schema.String,
    embedding: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("embedded"),
    id: Schema.Number,
    embedding: Schema.NullOr(Schema.String),
    message: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("problem"),
    camera: Schema.NullOr(Schema.String),
    message: Schema.String,
  }),
]);

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Outgoing));

/** The detector stopped, or couldn't start. */
class DetectorStopped extends Schema.TaggedError<DetectorStopped>()(
  "DetectorStopped",
  { message: Schema.String },
) {}

const line = (message: Protocol.Incoming) => `${JSON.stringify(message)}\n`;

const job: Job = {
  id: "detect",
  kind: "detect",
  name: "Detect people, vehicles and animals",
  state: "waiting",
  detail: "Starting",
  since: "",
};

/** What runs the detector: Node, and the detector's script. */
export const detectorProgram = Effect.gen(function* () {
  const path = yield* Path.Path;

  const node = yield* Config.String("KESTREL_NODE").pipe(
    Config.withDefault("node"),
  );

  // The detector built into the app, or else its source beside the server's
  const script = yield* Config.String("KESTREL_DETECT").pipe(
    Config.withDefault(
      path.join(import.meta.dir, "..", "..", "detect", "src", "main.ts"),
    ),
  );

  return { node, script };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sources = yield* Sources;
    const go2rtc = yield* Go2rtc;
    const jobs = yield* Jobs;
    const events = yield* EventStore;
    const pictures = yield* Pictures;
    const searchStore = yield* SearchStore;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const { node, script } = yield* detectorProgram;

    const ffmpeg = yield* Config.String("KESTREL_FFMPEG").pipe(
      Config.withDefault("ffmpeg"),
    );

    const now = Clock.currentTimeMillis.pipe(
      Effect.map((millis) => new Date(millis).toISOString()),
    );

    const report = (change: (job: Job) => Job) =>
      jobs.update(job.id, (was) => change(was ?? job));

    const failed = (message: string) =>
      Effect.gen(function* () {
        const at = yield* now;

        yield* Effect.logWarning(`Detection: ${message}`);
        yield* report((was) => ({ ...was, lastError: { at, message } }));
      });

    const watchedOf = (camera: CameraDetection) =>
      go2rtc.detectFrom(camera.camera, camera.stream).pipe(
        Effect.map((stream): Protocol.WatchedCamera => ({
          camera: camera.camera,
          // Picture only, so no sound is asked of the camera for detection
          stream: `rtsp://127.0.0.1:${go2rtc.rtspPort}/${stream}?video`,
          labels: camera.labels,
          masks: camera.masks,
          zones: camera.zones,
        })),
      );

    /** The cameras to watch now. */
    const wanted = yield* SubscriptionRef.make<
      ReadonlyArray<Protocol.WatchedCamera>
    >([]);

    // Picked again as sources list their sub streams, which they can do
    // after go2rtc starts, so a camera isn't left on its main stream
    yield* sources.detection.pipe(
      Stream.zipLatest(go2rtc.subStreams),
      Stream.mapEffect(([cameras]) => Effect.forEach(cameras, watchedOf)),
      Stream.runForEach((cameras) => SubscriptionRef.set(wanted, cameras)),
      Effect.forkScoped,
    );

    /** The detector's input: the cameras each time they change, and each source's motion. */
    const input = Stream.merge(
      SubscriptionRef.changes(wanted).pipe(
        Stream.zipLatest(sources.search),
        Stream.map(([cameras, search]) =>
          line({ type: "watch", cameras, search }),
        ),
      ),
      events.live.pipe(
        Stream.filter(
          (event) =>
            event.by === undefined &&
            event.camera !== null &&
            (event.kind === "motion" || event.kind === "PIR") &&
            event.active !== false,
        ),
        Stream.map((event) =>
          line({ type: "motion", camera: event.camera ?? "" }),
        ),
      ),
    ).pipe(Stream.encodeText);

    const found = (message: Protocol.FoundMessage | Protocol.ParcelMessage) =>
      Effect.gen(function* () {
        const event = {
          source: cameraParts(message.camera).source,
          camera: message.camera,
          // A parcel is seen once, as whoever left it goes, so it neither starts nor ends
          ...(message.type === "parcel"
            ? { kind: "parcel" as const, active: null }
            : { kind: message.label, active: message.active }),
          time: null,
          receivedAt: yield* now,
          by: "kestrel",
          score: message.score,
          ...(message.type === "found" && { track: message.id }),
        } satisfies CameraEvent;

        yield* events.publish(
          message.zone === null ? event : { ...event, zone: message.zone },
        );
      });

    const searching = sources.search.pipe(
      Stream.runHead,
      Effect.map(Option.getOrElse(() => false)),
    );

    /** Keeps a find the detector sent, while search is still on. */
    const kept = (message: Protocol.KeptMessage) =>
      Effect.gen(function* () {
        if (!(yield* searching)) return;

        yield* searchStore.keep(
          {
            camera: message.camera,
            kind: message.label,
            zone: message.zone,
            time: message.at,
            score: message.score,
            box: message.box,
            track: message.id,
          },
          Buffer.from(message.image, "base64"),
          floatsOf(message.embedding),
        );
      });

    /** The running detector's input for pictures to embed, or null while none runs. */
    let asking: Queue.Queue<string> | null = null;
    let lastAsk = 0;

    /** Cameras' own finds whose pictures the detector is embedding, by ask. */
    const asked = new Map<
      number,
      { readonly find: NewFind; readonly still: Uint8Array }
    >();

    /**
     * A find a camera reports itself: has a whole picture of it embedded,
     * unless Kestrel's detector looks for that there, and so keeps its own.
     */
    const cameraFound = (event: CameraEvent) =>
      Effect.gen(function* () {
        const { camera, kind } = event;

        if (camera === null || !isLabel(kind) || !(yield* searching)) return;

        const cameras = yield* SubscriptionRef.get(wanted);

        // Only a running detector can embed it
        if (
          asking === null ||
          cameras.some(
            (each) => each.camera === camera && each.labels.includes(kind),
          )
        ) {
          return;
        }

        const picture = yield* pictures.frame(camera, { width: 416 });

        if (picture.contentType !== "image/jpeg") {
          return yield* Effect.logWarning(
            `Search: ${camera}'s picture isn't a JPEG, so its find isn't kept`,
          );
        }

        // It may have stopped while the picture was taken
        if (asking === null) return;

        const id = ++lastAsk;

        asked.set(id, {
          find: {
            camera,
            kind,
            zone: event.zone ?? null,
            time: event.receivedAt,
            score: null,
            box: null,
          },
          still: picture.data,
        });

        yield* Queue.offer(
          asking,
          line({
            type: "embed",
            id,
            image: Buffer.from(picture.data).toString("base64"),
          }),
        );
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning(`Search: a find isn't kept: ${error.message}`),
        ),
      );

    const embedded = (message: Protocol.EmbeddedMessage) =>
      Effect.gen(function* () {
        const waiting = asked.get(message.id);

        asked.delete(message.id);

        if (waiting === undefined || !(yield* searching)) return;

        if (message.embedding === null) {
          return yield* Effect.logWarning(
            `Search: ${waiting.find.camera}'s find isn't kept: ${message.message}`,
          );
        }

        yield* searchStore.keep(
          waiting.find,
          waiting.still,
          floatsOf(message.embedding),
        );
      });

    yield* events.live.pipe(
      Stream.filter(
        (event) =>
          event.by === undefined &&
          event.active === true &&
          isLabel(event.kind),
      ),
      // Several at once, so one slow camera doesn't hold back another's picture
      Stream.mapEffect(cameraFound, { concurrency: 4, unordered: true }),
      Stream.runDrain,
      Effect.forkScoped,
    );

    const take = (text: string) => {
      const message = decodeLine(text);

      if (Option.isNone(message)) {
        // Cut short, as a line can carry a picture
        return text.trim() === "" ? Effect.void : failed(text.slice(0, 300));
      }

      switch (message.value.type) {
        case "ready": {
          const device = message.value.device;

          return Effect.gen(function* () {
            const cameras = (yield* SubscriptionRef.get(wanted)).length;

            yield* Effect.logInfo(
              `Detection is watching ${cameras} cameras on the ${device}`,
            );

            yield* report((was) => ({
              ...was,
              state: "running",
              detail: `Watching on the ${device}`,
            }));
          });
        }

        case "found":
        case "parcel":
          return found(message.value);

        case "kept":
          return kept(message.value);

        case "embedded":
          return embedded(message.value);

        case "problem":
          return failed(
            message.value.camera === null
              ? message.value.message
              : `${message.value.camera}: ${message.value.message}`,
          );
      }
    };

    /** Runs the detector until it exits, starting it again when it does. */
    const run = Effect.scoped(
      Effect.gen(function* () {
        yield* report((was) => ({
          ...was,
          state: "waiting",
          detail: "Getting the model ready",
        }));

        const files = yield* detectorFiles();

        const asks = yield* Queue.unbounded<string>();

        const handle = yield* spawner.spawn(
          ChildProcess.make(
            node,
            [
              script,
              "--runtime",
              files.runtime,
              "--model",
              files.model,
              "--ffmpeg",
              ffmpeg,
              "--parcels",
              files.parcels,
            ],
            {
              // In the server's own process group, so stopping it stops the detector too
              detached: false,
              stdin: {
                stream: Stream.merge(
                  input,
                  Stream.fromQueue(asks).pipe(Stream.encodeText),
                ),
              },
              stdout: "pipe",
              stderr: "pipe",
            },
          ),
        );

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            asking = asks;
          }),
          () =>
            Effect.sync(() => {
              asking = null;
              asked.clear();
            }),
        );

        yield* handle.stderr.pipe(
          Stream.decodeText,
          Stream.splitLines,
          // The Intel GPU's compiler counts its warnings on stderr each time
          // it builds the model, which is no problem of ours
          Stream.filter(
            (line) =>
              line.trim() !== "" && !/^\d+ warnings? generated\.?$/.test(line),
          ),
          Stream.runForEach(failed),
          Effect.ignore,
          Effect.forkScoped,
        );

        yield* handle.stdout.pipe(
          Stream.decodeText,
          Stream.splitLines,
          Stream.runForEach(take),
          Effect.ignore,
          Effect.forkScoped,
        );

        const code = yield* handle.exitCode;

        return yield* new DetectorStopped({
          message: `The detector exited with code ${code}`,
        });
      }),
    ).pipe(
      // Whatever it found and hadn't seen end, such as when it's stopped for
      // using too much memory, ends with it, so nothing stays on
      Effect.ensuring(
        Effect.gen(function* () {
          const open: ReadonlyArray<typeof CameraEvent.Type> =
            (yield* events.active).filter((event) => event.by === "kestrel");

          const receivedAt = yield* now;

          yield* Effect.forEach(
            open,
            (event) => events.publish({ ...event, active: false, receivedAt }),
            { discard: true },
          );
        }),
      ),
      Effect.tapError((error) =>
        Effect.gen(function* () {
          yield* failed(error.message);
          yield* report((was) => ({
            ...was,
            state: "failed",
            detail: "Starting again shortly",
          }));
        }),
      ),
      Effect.retry(restart),
    );

    // Running only while a camera has detection on
    yield* SubscriptionRef.changes(wanted).pipe(
      Stream.map((cameras) => cameras.length > 0),
      Stream.changes,
      Stream.switchMap((on) =>
        on ? Stream.fromEffect(run) : Stream.fromEffect(jobs.remove(job.id)),
      ),
      Stream.runDrain,
      Effect.forkScoped,
    );
  }),
);
