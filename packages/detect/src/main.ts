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
 * reported as a parcel as they go (see `Parcels.ts`).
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
import { pictureReader, type Picture } from "./Frames.ts";
import { motionWatcher } from "./Motion.ts";
import * as Parcels from "./Parcels.ts";
import type {
  Box,
  Incoming,
  Label,
  Outgoing,
  Point,
  WatchedCamera,
} from "./Protocol.ts";
import { tracker, type TrackChange } from "./Tracker.ts";
import * as Yolox from "./Yolox.ts";
import { zoneFollower } from "./Zones.ts";

const { values: options } = parseArgs({
  options: {
    runtime: { type: "string" },
    model: { type: "string" },
    ffmpeg: { type: "string", default: "ffmpeg" },
    device: { type: "string", default: "GPU" },
    parcels: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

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
 * SigLIP's image half, compiled the first time a camera looks for parcels,
 * so it takes no memory until then. On the CPU: Intel's integrated graphics
 * can't compile it in fp16, and in fp32 took three times as long as the CPU.
 */
let parcelLook: Promise<ReturnType<typeof compiled.createInferRequest>> | null =
  null;

/** Whether the parcel look failed, so it isn't tried again on every picture. */
let parcelsBroken = false;

const parcelRequest = (file: string) =>
  (parcelLook ??= core.readModel(file).then(async (vision) => {
    if (vision.isDynamic()) vision.reshape(`[${parcelDims.join(",")}]`);

    const each = await core.compileModel(vision, "CPU", {
      PERFORMANCE_HINT: "LATENCY",
    });

    return each.createInferRequest();
  }));

let lastId = 0;
const nextId = () => ++lastId;

interface Watching {
  readonly config: WatchedCamera;
  readonly key: string;
  readonly labels: ReadonlySet<Label | "parcel">;
  readonly motion: (picture: Picture) => boolean;
  readonly tracks: ReturnType<typeof tracker>;
  readonly zones: ReturnType<typeof zoneFollower>;
  /** Each person's last parcel look and the tallest they've been, as a share of the picture, by their track's id. */
  readonly people: Map<
    number,
    { readonly last: number; readonly tallest: number }
  >;
  /**
   * The parcel looks at everyone close since someone came close, in order,
   * as one visit, since a person's track can break in two as they turn at
   * the door: each score, the zone and track it was of, when anyone was
   * last close, and whether any of them has gone out of sight walking away,
   * rather than close by, such as in through the door.
   */
  visit: {
    readonly scores: Array<number>;
    readonly zones: Array<string | null>;
    readonly ids: Array<number>;
    close: number;
    walkedAway: boolean;
  } | null;
  ffmpeg: ChildProcess | null;
  stopped: boolean;
  wait: number;
  timer: NodeJS.Timeout | null;
  lookUntil: number;
  latest: Picture | null;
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

  for (const zone of camera.zones.end(change.id)) {
    sendFound(camera, change, zone);
  }

  if (
    camera.visit?.ids.includes(change.id) === true &&
    !Parcels.wentInClose(change.box)
  ) {
    camera.visit.walkedAway = true;
  }

  camera.people.delete(change.id);
};

/**
 * The end of a visit: a parcel, if someone carried something up, left
 * without it and walked away, as anyone of the visit still in sight is.
 */
const endVisit = (camera: Watching) => {
  const visit = camera.visit;

  camera.visit = null;

  if (visit === null) return;

  const walkedAway =
    visit.walkedAway ||
    camera.tracks.started().some((track) => visit.ids.includes(track.id));

  const score = Parcels.delivered(visit.scores, walkedAway);

  if (score === undefined) return;

  // Where it was carried surest, such as the door, not where they left by
  const surest = visit.scores.indexOf(Math.max(...visit.scores));

  send({
    type: "parcel",
    camera: camera.config.camera,
    id: visit.ids[surest] ?? 0,
    zone: visit.zones[surest] ?? null,
    score: Math.round(score * 100) / 100,
  });
};

/**
 * A second look at each person close enough, at most every `lookEvery`,
 * for something they're carrying, and the visit's end once nobody's been
 * close for a while.
 */
const lookForParcels = async (
  camera: Watching,
  picture: Picture,
  file: string,
) => {
  const now = Date.now();
  let close = false;

  for (const track of camera.tracks.started()) {
    if (track.label !== "person") continue;

    const [, top, , bottom] = track.box;
    const height = bottom - top;
    const person = camera.people.get(track.id);
    const tallest = Math.max(height, person?.tallest ?? 0);
    const last = person?.last ?? 0;

    camera.people.set(track.id, { last, tallest });

    if (height < Parcels.closeEnough) continue;

    close = true;

    if (now - last < Parcels.lookEvery || Parcels.cutOff(track.box, tallest)) {
      continue;
    }

    const vision = await parcelRequest(file);

    const result = await vision.inferAsync([
      new ov.Tensor(
        ov.element.f32,
        parcelDims,
        Parcels.toTensor(picture, track.box),
      ),
    ]);

    // Its pooled embedding, the one output of one row, whatever it's named
    const embedding = Object.values(result)
      .find((output) => output.getShape().length === 2)
      ?.getData();

    if (!(embedding instanceof Float32Array) || camera.stopped) continue;

    const visit = (camera.visit ??= {
      scores: [],
      zones: [],
      ids: [],
      close: now,
      walkedAway: false,
    });

    visit.scores.push(Parcels.parcelScore(embedding));
    visit.zones.push(camera.zones.current(track.id));
    visit.ids.push(track.id);
    camera.people.set(track.id, { last: now, tallest });
  }

  if (camera.visit === null) return;

  if (close) {
    camera.visit.close = now;
  } else if (now - camera.visit.close > Parcels.visitEnds) {
    endVisit(camera);
  }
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
      }

      // Its failing, such as a model that won't load, stops only the parcel look
      if (parcels && options.parcels !== undefined) {
        try {
          await lookForParcels(camera, picture, options.parcels);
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
    void infer().catch(fail);

    return;
  }

  camera.latest = null;

  clear(camera);
};

/** Ends every track as the camera stops looking, and the visit with them. */
function clear(camera: Watching) {
  for (const change of camera.tracks.clear()) report(camera, change);

  if (camera.visit !== null) endVisit(camera);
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

  ffmpeg.stdout.on("data", (chunk: Buffer) => {
    camera.wait = firstWait;

    for (const picture of read(chunk)) take(camera, picture);
  });

  ffmpeg.stderr.on("data", (chunk: Buffer) => {
    said = chunk.toString().trim().split("\n").at(-1) ?? said;
  });

  ffmpeg.on("error", (error) => {
    said = error.message;
  });

  ffmpeg.on("close", (code) => {
    camera.ffmpeg = null;

    if (camera.stopped) return;

    clear(camera);

    send({
      type: "problem",
      camera: camera.config.camera,
      message: `Its stream stopped (${said === "" ? `ffmpeg exited with ${code}` : said}); opening it again in ${camera.wait / 1000} seconds`,
    });

    camera.timer = setTimeout(() => open(camera), camera.wait);
    camera.wait = Math.min(longestWait, camera.wait * 2);
  });
};

const stop = (camera: Watching) => {
  camera.stopped = true;
  camera.latest = null;

  if (camera.timer !== null) clearTimeout(camera.timer);

  camera.ffmpeg?.kill("SIGTERM");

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

    const camera: Watching = {
      config,
      key: JSON.stringify(config),
      labels: new Set(config.labels),
      motion: motionWatcher(config.masks),
      tracks: tracker(nextId),
      zones: zoneFollower(config.zones),
      people: new Map(),
      visit: null,
      ffmpeg: null,
      stopped: false,
      wait: firstWait,
      timer: null,
      lookUntil: 0,
      latest: null,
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
      watch(message.cameras);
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
