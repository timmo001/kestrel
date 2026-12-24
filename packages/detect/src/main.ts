/**
 * Kestrel's detector: a Node program the server starts with the cameras to
 * watch (timmo001/kestrel#38). For each, ffmpeg reads its stream at 5
 * pictures a second, scaled to fit the model; Kestrel's own motion, outside
 * the masks, or the source's, sent by the server, has it look for 10
 * seconds; and while it looks, YOLOX-Tiny runs on OpenVINO, on the GPU where
 * there is one. What it finds is tracked and reported as it starts, as it
 * walks into another zone and as it ends, in each zone it was reported in,
 * a JSON line each on stdout (see `Protocol.ts`). On a camera that looks
 * for parcels, SigLIP takes a second look at each person who comes close,
 * on the CPU, and someone who carried something up and left without it is
 * reported as a parcel as they go (see `Parcels.ts`). While search is on, the
 * best picture of each find is sent with SigLIP's embedding of it as it ends
 * (see `BestFrame.ts`), and SigLIP embeds any picture the server sends. A
 * stream that ends, sends no first picture within 60 seconds, or then none
 * for 20, is reported and opened again, waiting longer each time.
 *
 *     node main.ts --runtime <OpenVINO's folder> --model yolox_tiny.onnx \
 *       --ffmpeg ffmpeg [--device GPU] [--parcels vision_model_fp16.onnx]
 *
 * OpenVINO comes from the folder the server unpacked it to, so the program
 * itself is one file with nothing native in it.
 *
 * @module
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import type { NodeAddon } from "openvino-node";
import { insideAny } from "./Areas.ts";
import { bestFrames } from "./BestFrame.ts";
import { pictureReader, type Picture } from "./Frames.ts";
import { motionWatcher } from "./Motion.ts";
import * as Parcels from "./Parcels.ts";
import { textSearch } from "./TextSearch.ts";
import { turns } from "./Turns.ts";
import type {
  Box,
  Incoming,
  Label,
  Outgoing,
  Point,
  WatchedCamera,
} from "./Protocol.ts";
import { tracker, type TrackChange } from "./Tracker.ts";
import { visitWatcher, type Delivered, type Look } from "./Visits.ts";
import * as Yolox from "./Yolox.ts";
import { zoneFollower } from "./Zones.ts";

const { values: options } = parseArgs({
  options: {
    runtime: { type: "string" },
    model: { type: "string" },
    ffmpeg: { type: "string", default: "ffmpeg" },
    device: { type: "string", default: "GPU" },
    parcels: { type: "string" },
    mode: { type: "string" },
    tokenizer: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

// Before any model loads, as search's text half needs none of the detector's
if (options.mode === "text") {
  if (
    options.runtime === undefined ||
    options.model === undefined ||
    options.tokenizer === undefined
  ) {
    process.exit(2);
  }

  await textSearch({
    runtime: options.runtime,
    model: options.model,
    tokenizer: options.tokenizer,
  });

  process.exit(0);
}

// So the server knows it among its processes, such as to leave its memory out of Kestrel's limit
process.title = "kestrel-detect";

const send = (message: Outgoing) => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

const usage =
  "kestrel-detect --runtime <OpenVINO's folder> --model <yolox_tiny.onnx> [--ffmpeg ffmpeg] [--device GPU] [--parcels <SigLIP's vision_model_fp16.onnx>]\n";

if (options.help) {
  process.stdout.write(usage);
  process.exit(0);
}

if (options.runtime === undefined || options.model === undefined) {
  process.stderr.write(usage);
  process.exit(2);
}

/** Pictures a second read from each camera. */
const rate = 5;

/** How long it looks after motion, in ms. */
const lookFor = 10_000;

/** How long a stream waits to open again, in ms, at first and at most. */
const firstWait = 5_000;
const longestWait = 60_000;

/**
 * How long a stream may take to send its first picture, as one can be slow to
 * start, and then go without one, before it's opened again, in ms.
 */
const startsWithin = 60_000;
const silentFor = 20_000;

const load: (file: string) => NodeAddon = createRequire(import.meta.url);

const ov = load(resolve(options.runtime, "ov_node_addon.node"));

const core = new ov.Core();

// The GPU where there is one, else the CPU
const device = core.getAvailableDevices().includes(options.device)
  ? options.device
  : "CPU";

const dims = [1, 3, Yolox.size, Yolox.size];
const model = await core.readModel(options.model);

// Fixed at the size it's fed, since the GPU runs dynamic shapes slowly
if (model.isDynamic()) model.reshape(`[${dims.join(",")}]`);

const compiled = await core.compileModel(model, device, {
  PERFORMANCE_HINT: "LATENCY",
});

const request = compiled.createInferRequest();

send({ type: "ready", device });

const parcelDims = [1, 3, Parcels.size, Parcels.size];

/**
 * SigLIP's image half, compiled the first time a camera looks for parcels or
 * search needs it, so it takes no memory until then. On the CPU: Intel's
 * integrated graphics can't compile it in fp16, and in fp32 took three times
 * as long as the CPU.
 */
let siglip: Promise<ReturnType<typeof compiled.createInferRequest>> | null =
  null;

/** Whether the parcel look failed, so it isn't tried again on every picture. */
let parcelsBroken = false;

const visionRequest = (file: string) =>
  (siglip ??= core.readModel(file).then(async (vision) => {
    if (vision.isDynamic()) vision.reshape(`[${parcelDims.join(",")}]`);

    const each = await core.compileModel(vision, "CPU", {
      PERFORMANCE_HINT: "LATENCY",
    });

    return each.createInferRequest();
  }));

/** SigLIP's looks, one at a time, as its one request can't take two at once. */
const siglipTurn = turns();

/**
 * SigLIP's embedding of a box of a picture, or none when it gives none. The
 * parcel look goes `first`, as the detection loop waits for it.
 */
const embeddingOf = (file: string, picture: Picture, box: Box, first = false) =>
  siglipTurn(async () => {
    const vision = await visionRequest(file);

    const result = await vision.inferAsync([
      new ov.Tensor(ov.element.f32, parcelDims, Parcels.toTensor(picture, box)),
    ]);

    // Its pooled embedding, the one output of one row, whatever it's named
    const output = Object.values(result)
      .find((each) => each.getShape().length === 2)
      ?.getData();

    return output instanceof Float32Array ? output.slice() : undefined;
  }, first);

const base64Of = (floats: Float32Array) =>
  Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength).toString(
    "base64",
  );

/** Runs ffmpeg once over `input`, to make a JPEG or to read one. */
const convert = (args: ReadonlyArray<string>, input: Uint8Array) =>
  new Promise<Buffer>((done, reject) => {
    const ffmpeg = spawn(options.ffmpeg, ["-loglevel", "error", ...args], {
      timeout: 10_000,
      killSignal: "SIGKILL",
    });

    const output: Array<Buffer> = [];
    let said = "";

    ffmpeg.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    ffmpeg.stderr.on("data", (chunk: Buffer) => {
      said = chunk.toString().trim().split("\n").at(-1) ?? said;
    });
    // It ending before it has read everything is told by how it closes
    ffmpeg.stdin.on("error", () => {});
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      if (code === 0) done(Buffer.concat(output));
      else reject(new Error(said || `ffmpeg exited with ${code}`));
    });
    ffmpeg.stdin.end(input);
  });

/** A picture as a JPEG at about quality 85. */
const jpegOf = ({ width, height, rgb }: Picture) =>
  convert(
    [
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${width}x${height}`,
      "-i",
      "pipe:0",
      "-frames:v",
      "1",
      "-pix_fmt",
      "yuvj420p",
      "-q:v",
      "4",
      "-f",
      "mjpeg",
      "pipe:1",
    ],
    rgb,
  );

/** A JPEG's picture, scaled to fit what the camera's own pictures are. */
const pictureOf = async (jpeg: Uint8Array) =>
  pictureReader()(
    await convert(
      [
        "-f",
        "image2pipe",
        "-i",
        "pipe:0",
        "-frames:v",
        "1",
        "-vf",
        `scale=${Yolox.size}:${Yolox.size}:force_original_aspect_ratio=decrease`,
        "-c:v",
        "ppm",
        "-f",
        "image2pipe",
        "pipe:1",
      ],
      jpeg,
    ),
  )[0];

/** Answers the server's ask for a whole picture's embedding. */
const embed = async (id: number, image: string) => {
  try {
    const picture = await pictureOf(Buffer.from(image, "base64"));

    const embedding =
      picture === undefined || options.parcels === undefined
        ? undefined
        : await embeddingOf(options.parcels, picture, [0, 0, 1, 1]);

    send({
      type: "embedded",
      id,
      embedding: embedding === undefined ? null : base64Of(embedding),
      message: embedding === undefined ? "There's nothing to embed it" : null,
    });
  } catch (error) {
    send({ type: "embedded", id, embedding: null, message: String(error) });
  }
};

/** Whether finds are kept for search, as the server last said. */
let search = false;

/** A look at a find, as search keeps it. */
interface Kept {
  readonly picture: Picture;
  readonly box: Box;
  readonly score: number;
  readonly zone: string | null;
  /** When the picture was taken, in ms. */
  readonly at: number;
  /** Its box's embedding, where the parcel look has made it already. */
  readonly embedding?: Float32Array;
}

/** Sends a find for search to keep, with its picture and embedding. */
const keep = async (
  camera: string,
  id: number,
  label: Label | "parcel",
  { picture, box, score, zone, at, embedding }: Kept,
) => {
  try {
    if (!search || options.parcels === undefined) return;

    const made =
      embedding ?? (await embeddingOf(options.parcels, picture, box));

    if (made === undefined) return;

    send({
      type: "kept",
      camera,
      id,
      label,
      zone,
      box,
      score: Math.round(score * 100) / 100,
      at: new Date(at).toISOString(),
      image: (await jpegOf(picture)).toString("base64"),
      embedding: base64Of(made),
    });
  } catch (error) {
    send({
      type: "problem",
      camera,
      message: `Couldn't keep a find for search: ${String(error)}`,
    });
  }
};

let lastId = 0;
const nextId = () => ++lastId;

interface Watching {
  readonly config: WatchedCamera;
  readonly key: string;
  readonly labels: ReadonlySet<Label | "parcel">;
  readonly motion: (picture: Picture) => boolean;
  readonly tracks: ReturnType<typeof tracker>;
  readonly zones: ReturnType<typeof zoneFollower>;
  readonly visits: ReturnType<typeof visitWatcher<Kept>>;
  /** The best look at each find so far, while search is on. */
  readonly best: ReturnType<typeof bestFrames<Kept>>;
  ffmpeg: ChildProcess | null;
  stopped: boolean;
  wait: number;
  timer: NodeJS.Timeout | null;
  silence: NodeJS.Timeout | null;
  lookUntil: number;
  latest: Picture | null;
  /** When `latest` was taken, in ms. */
  latestAt: number;
}

const watching = new Map<string, Watching>();

const feetOf = ([left, , right, bottom]: Box): Point => [
  (left + right) / 2,
  bottom,
];

const sendFound = (
  camera: Watching,
  change: TrackChange,
  zone: string | null,
) => {
  // People tracked only for the parcel look aren't reported themselves
  if (!camera.labels.has(change.label)) return;

  send({
    type: "found",
    camera: camera.config.camera,
    id: change.id,
    label: change.label,
    zone,
    box: change.box,
    score: Math.round(change.score * 100) / 100,
    active: change.active,
  });
};

const report = (camera: Watching, change: TrackChange) => {
  if (change.active) {
    sendFound(
      camera,
      change,
      camera.zones.start(change.id, feetOf(change.box)),
    );

    return;
  }

  const best = camera.best.take(change.id);
  const lastZone = camera.zones.current(change.id);

  for (const zone of camera.zones.end(change.id)) {
    sendFound(camera, change, zone);
  }

  camera.visits.ended(change);

  if (best !== undefined) {
    void keep(camera.config.camera, change.id, change.label, {
      ...best,
      zone: best.zone ?? lastZone,
    });
  }
};

/** A parcel left as a visit ends, if one was. */
const sendParcel = (camera: Watching, parcel: Delivered<Kept> | undefined) => {
  if (parcel === undefined) return;

  send({
    type: "parcel",
    camera: camera.config.camera,
    id: parcel.id,
    zone: parcel.zone,
    score: Math.round(parcel.score * 100) / 100,
  });

  if (parcel.kept !== undefined) {
    void keep(camera.config.camera, parcel.id, "parcel", {
      ...parcel.kept,
      zone: parcel.zone,
      score: parcel.score,
    });
  }
};

/** SigLIP's look at a person in a picture: how sure it is they carry something. */
const parcelLookAt =
  (picture: Picture, at: number, file: string): Look<Kept> =>
  async (box, hold) => {
    const embedding = await embeddingOf(file, picture, box, true);

    if (embedding === undefined) return undefined;

    const score = Parcels.parcelScore(embedding);

    // The zone and score are the parcel's own, filled in if it's one
    if (search) hold({ picture, box, at, embedding, score, zone: null });

    return score;
  };

let busy = false;
let turn = 0;

/** Runs the model on each camera's newest picture in turn, while any has one waiting. */
const infer = async () => {
  if (busy) return;

  busy = true;

  try {
    while (true) {
      const cameras = [...watching.values()];
      const waiting = cameras.filter((camera) => camera.latest !== null);
      const camera = waiting[turn++ % Math.max(1, waiting.length)];

      if (camera === undefined) break;

      const picture = camera.latest;
      const at = camera.latestAt;

      camera.latest = null;

      if (picture === null) continue;

      const { tensor, placement } = Yolox.toTensor(picture);

      const result = await request.inferAsync([
        new ov.Tensor(ov.element.f32, dims, tensor),
      ]);

      const output = result.output?.getData();

      if (!(output instanceof Float32Array) || camera.stopped) continue;

      const parcels =
        camera.labels.has("parcel") &&
        options.parcels !== undefined &&
        !parcelsBroken;

      // Feet under a mask don't count, as motion there doesn't, and people
      // are followed for the parcel look even where they aren't reported
      const found = Yolox.decode(output, placement).filter(
        (each) =>
          (camera.labels.has(each.label) ||
            (parcels && each.label === "person")) &&
          !insideAny(
            [(each.box[0] + each.box[2]) / 2, each.box[3]],
            camera.config.masks,
          ),
      );

      for (const change of camera.tracks.update(found)) report(camera, change);

      // Started again in a zone it's walked into, such as up the drive to the door
      for (const track of camera.tracks.started()) {
        const zone = camera.zones.move(track.id, feetOf(track.box));

        if (zone !== undefined) sendFound(camera, track, zone);

        // Only where this picture is what has it there, not one it's missed in
        const now = found.find((each) => each.box === track.box);

        if (search && now !== undefined && camera.labels.has(track.label)) {
          camera.best.see(track.id, {
            picture,
            box: now.box,
            score: now.score,
            zone: camera.zones.current(track.id),
            at,
          });
        }
      }

      // Its failing, such as a model that won't load, stops only the parcel look
      if (parcels && options.parcels !== undefined) {
        try {
          sendParcel(
            camera,
            await camera.visits.look(
              Date.now(),
              parcelLookAt(picture, at, options.parcels),
            ),
          );
        } catch (error) {
          parcelsBroken = true;

          send({
            type: "problem",
            camera: null,
            message: `The parcel look stopped: ${String(error)}`,
          });
        }
      }
    }
  } finally {
    busy = false;
  }
};

const look = (camera: Watching) => {
  camera.lookUntil = Date.now() + lookFor;
};

const take = (camera: Watching, picture: Picture) => {
  if (camera.motion(picture)) look(camera);

  if (Date.now() < camera.lookUntil) {
    camera.latest = picture;
    camera.latestAt = Date.now();
    void infer().catch(fail);

    return;
  }

  camera.latest = null;

  clear(camera);
};

/** Ends every track as the camera stops looking, and the visit with them. */
function clear(camera: Watching) {
  for (const change of camera.tracks.clear()) report(camera, change);

  sendParcel(camera, camera.visits.end());
}

const open = (camera: Watching) => {
  camera.timer = null;

  // Each picture is stamped as it arrives, so a stream whose own times jump,
  // such as after go2rtc starts again, can't have the fps filter make up
  // thousands of pictures to fill the gap. Two threads keep a camera's
  // main stream, if chosen, to a few hundred MB.
  const ffmpeg = spawn(
    options.ffmpeg,
    [
      "-loglevel",
      "error",
      "-threads",
      "2",
      "-use_wallclock_as_timestamps",
      "1",
      "-rtsp_transport",
      "tcp",
      "-i",
      camera.config.stream,
      "-an",
      "-vf",
      `fps=${rate},scale=${Yolox.size}:${Yolox.size}:force_original_aspect_ratio=decrease`,
      "-c:v",
      "ppm",
      "-f",
      "image2pipe",
      "-",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  camera.ffmpeg = ffmpeg;

  const read = pictureReader();
  let said = "";
  // When it was opened, or sent its last picture
  let since = performance.now();
  let pictured = false;
  // How long it had sent no picture for, in seconds, once ended for that
  let silent: number | null = null;

  // A stream can stay connected and send nothing, such as when go2rtc is
  // retrying the camera for a reader it already has, while a new reader
  // would be given its next source. Killed, as ffmpeg ignores being asked to
  // end while it still reads the stream's sound and no picture
  const end = () => {
    silent = Math.round((performance.now() - since) / 1000);
    ffmpeg.kill("SIGKILL");
  };

  let silence = setTimeout(end, startsWithin);

  camera.silence = silence;

  ffmpeg.stdout.on("data", (chunk: Buffer) => {
    camera.wait = firstWait;

    for (const picture of read(chunk)) {
      since = performance.now();

      if (pictured) {
        silence.refresh();
      } else {
        pictured = true;
        clearTimeout(silence);
        silence = setTimeout(end, silentFor);
        camera.silence = silence;
      }

      take(camera, picture);
    }
  });

  ffmpeg.stderr.on("data", (chunk: Buffer) => {
    said = chunk.toString().trim().split("\n").at(-1) ?? said;
  });

  ffmpeg.on("error", (error) => {
    said = error.message;
  });

  ffmpeg.on("close", (code) => {
    clearTimeout(silence);
    camera.ffmpeg = null;

    if (camera.stopped) return;

    clear(camera);

    const why =
      silent !== null
        ? `no picture for ${silent} seconds`
        : said === ""
          ? `ffmpeg exited with ${code}`
          : said;

    send({
      type: "problem",
      camera: camera.config.camera,
      message: `Its stream stopped (${why}); opening it again in ${camera.wait / 1000} seconds`,
    });

    camera.timer = setTimeout(() => open(camera), camera.wait);
    camera.wait = Math.min(longestWait, camera.wait * 2);
  });
};

const stop = (camera: Watching) => {
  camera.stopped = true;
  camera.latest = null;

  if (camera.timer !== null) clearTimeout(camera.timer);

  if (camera.silence !== null) clearTimeout(camera.silence);

  // It only writes pictures to a pipe, so has nothing to finish
  camera.ffmpeg?.kill("SIGKILL");

  clear(camera);
};

const watch = (cameras: ReadonlyArray<WatchedCamera>) => {
  const wanted = new Map(
    cameras.map((config) => [config.camera, config] as const),
  );

  for (const [id, camera] of watching) {
    const config = wanted.get(id);

    if (config === undefined || JSON.stringify(config) !== camera.key) {
      stop(camera);
      watching.delete(id);
    }
  }

  for (const [id, config] of wanted) {
    if (watching.has(id)) continue;

    const tracks = tracker(nextId);
    const zones = zoneFollower(config.zones);

    const camera: Watching = {
      config,
      key: JSON.stringify(config),
      labels: new Set(config.labels),
      motion: motionWatcher(config.masks),
      tracks,
      zones,
      visits: visitWatcher<Kept>({
        tracks,
        zones,
        stopped: () => camera.stopped,
      }),
      best: bestFrames<Kept>(),
      ffmpeg: null,
      stopped: false,
      wait: firstWait,
      timer: null,
      silence: null,
      lookUntil: 0,
      latest: null,
      latestAt: 0,
    };

    watching.set(id, camera);
    open(camera);
  }
};

const quit = (code: number) => {
  for (const camera of watching.values()) stop(camera);

  process.exit(code);
};

function fail(error: Error) {
  send({
    type: "problem",
    camera: null,
    message: error.message,
  });

  quit(1);
}

createInterface({ input: process.stdin })
  .on("line", (line) => {
    if (line.trim() === "") return;

    // From the server alone, which writes it from the same types
    const message: Incoming = JSON.parse(line);

    if (message.type === "watch") {
      search = message.search;

      if (!search) {
        for (const camera of watching.values()) camera.best.clear();
      }

      watch(message.cameras);
    } else if (message.type === "embed") {
      void embed(message.id, message.image);
    } else {
      const camera = watching.get(message.camera);

      if (camera !== undefined) look(camera);
    }
  })
  // The server's gone, or wants it stopped
  .on("close", () => quit(0));

process.on("SIGTERM", () => quit(0));

process.on("SIGINT", () => quit(0));

process.on("uncaughtException", fail);

/**
 * The most memory it uses before it stops, so the server starts it afresh:
 * after OpenVINO's GPU plugin corrupted its heap once, the detector grew
 * until the system killed the whole server, recording and all.
 */
const memoryLimit = 3 * 1024 ** 3;

/** Its memory, swapped out too where Linux says, as a leak shows there. */
const memoryUsed = () => {
  try {
    const status = readFileSync("/proc/self/status", "latin1");

    const kilobytes = (key: string) =>
      Number(new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(status)?.[1] ?? 0);

    return (kilobytes("VmRSS") + kilobytes("VmSwap")) * 1024;
  } catch {
    return process.memoryUsage().rss;
  }
};

setInterval(() => {
  const used = memoryUsed();

  if (used <= memoryLimit) return;

  send({
    type: "problem",
    camera: null,
    message: `It's using ${Math.round(used / 1024 ** 2)} MB, over its ${memoryLimit / 1024 ** 3} GB limit, so it's starting again`,
  });

  quit(1);
}, 30_000).unref();
