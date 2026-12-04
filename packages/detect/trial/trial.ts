/**
 * The stage 2 detection trial (timmo001/kestrel#38): runs one model on one
 * camera stream at a steady rate through OpenVINO, and prints a JSON line
 * a minute with how long each picture took, how many were dropped, the CPU
 * it and Kestrel used, and what it saw.
 *
 * The workspace doesn't run openvino-node's install script, so fetch its
 * runtime once where the trial runs (`bun pm trust openvino-node`), then run
 * it with the packaged app's Node, which strips the types itself:
 *
 *     node trial/trial.ts --model yolox --file yolox_tiny.onnx \
 *       --device GPU --stream rtsp://127.0.0.1:1985/camera_sub
 *
 * `--device` is `CPU` or `GPU`. `--cgroup` names a systemd cgroup, such as
 * `system.slice/kestrel-nvr.service`, whose CPU is reported beside it.
 * `--sample` writes the first picture with something on it, and what was
 * found, to check the boxes by eye.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import type { SupportedTypedArray } from "openvino-node";

const { values: options } = parseArgs({
  options: {
    model: { type: "string" },
    file: { type: "string" },
    device: { type: "string", default: "GPU" },
    stream: { type: "string" },
    fps: { type: "string", default: "5" },
    seconds: { type: "string", default: "3600" },
    threads: { type: "string", default: "2" },
    cgroup: { type: "string" },
    every: { type: "string", default: "60" },
    sample: { type: "string" },
  },
});

const fail = (message: string): never => {
  process.stderr.write(`${message}\n`);
  process.exit(2);
};

const modelName = options.model ?? fail("--model yolox or rfdetr is needed");
const file = options.file ?? fail("--file is needed");
const stream = options.stream ?? fail("--stream is needed");
const device = options.device;
const fps = Number(options.fps);
const seconds = Number(options.seconds);
const threads = Number(options.threads);
const every = Number(options.every);

/** COCO's labels Kestrel would report, by each model's own class numbers. */
const yoloxLabels = new Map([
  [0, "person"],
  [1, "bicycle"],
  [2, "car"],
  [3, "motorcycle"],
  [5, "bus"],
  [7, "truck"],
  [14, "bird"],
  [15, "cat"],
  [16, "dog"],
]);

const detrLabels = new Map([
  [1, "person"],
  [2, "bicycle"],
  [3, "car"],
  [4, "motorcycle"],
  [6, "bus"],
  [8, "truck"],
  [16, "bird"],
  [17, "cat"],
  [18, "dog"],
]);

interface Found {
  readonly label: string;
  readonly score: number;
  readonly box: readonly [number, number, number, number];
}

interface Detector {
  readonly size: number;
  /** Its outputs by name, in the order `decode` takes them. */
  readonly outputs: ReadonlyArray<string>;
  /** Letterboxed with grey, as YOLOX trains, or stretched, as RF-DETR does. */
  readonly letterbox: boolean;
  readonly toTensor: (rgb: Uint8Array) => Float32Array;
  readonly decode: (outputs: ReadonlyArray<Float32Array>) => Array<Found>;
}

const minScore = 0.5;

const iou = (a: Found["box"], b: Found["box"]) => {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const area = (box: Found["box"]) => (box[2] - box[0]) * (box[3] - box[1]);

  return inter / (area(a) + area(b) - inter);
};

const suppress = (found: Array<Found>) => {
  const kept: Array<Found> = [];

  for (const each of found.toSorted((a, b) => b.score - a.score)) {
    const overlaps = kept.some(
      (other) => other.label === each.label && iou(other.box, each.box) > 0.45,
    );

    if (!overlaps) kept.push(each);
  }

  return kept;
};

/** YOLOX: BGR from 0 to 255, and boxes on a grid per stride. */
const yolox = (size: number): Detector => ({
  size,
  outputs: ["output"],
  letterbox: true,
  toTensor: (rgb) => {
    const plane = size * size;
    const out = new Float32Array(3 * plane);

    for (let i = 0; i < plane; i++) {
      out[i] = rgb[i * 3 + 2] ?? 0;
      out[plane + i] = rgb[i * 3 + 1] ?? 0;
      out[2 * plane + i] = rgb[i * 3] ?? 0;
    }

    return out;
  },
  decode: ([out]) => {
    const found: Array<Found> = [];

    if (out === undefined) return found;

    let row = 0;

    for (const stride of [8, 16, 32]) {
      const cells = size / stride;

      for (let y = 0; y < cells; y++) {
        for (let x = 0; x < cells; x++, row++) {
          const at = row * 85;
          const objectness = out[at + 4] ?? 0;

          if (objectness < minScore) continue;

          let best = 0;
          let bestClass = -1;

          for (let c = 0; c < 80; c++) {
            const score = out[at + 5 + c] ?? 0;

            if (score > best) [best, bestClass] = [score, c];
          }

          const label = yoloxLabels.get(bestClass);
          const score = objectness * best;

          if (label === undefined || score < minScore) continue;

          const cx = ((out[at] ?? 0) + x) * stride;
          const cy = ((out[at + 1] ?? 0) + y) * stride;
          const w = Math.exp(out[at + 2] ?? 0) * stride;
          const h = Math.exp(out[at + 3] ?? 0) * stride;

          found.push({
            label,
            score,
            box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2],
          });
        }
      }
    }

    return suppress(found);
  },
});

/** RF-DETR: RGB from 0 to 1, and 300 queries with a logit per class. */
const rfdetr = (size: number): Detector => ({
  size,
  outputs: ["logits", "pred_boxes"],
  letterbox: false,
  toTensor: (rgb) => {
    const plane = size * size;
    const out = new Float32Array(3 * plane);

    for (let i = 0; i < plane; i++) {
      out[i] = (rgb[i * 3] ?? 0) / 255;
      out[plane + i] = (rgb[i * 3 + 1] ?? 0) / 255;
      out[2 * plane + i] = (rgb[i * 3 + 2] ?? 0) / 255;
    }

    return out;
  },
  decode: ([logits, boxes]) => {
    const found: Array<Found> = [];

    if (logits === undefined || boxes === undefined) return found;

    const classes = logits.length / 300;

    for (let q = 0; q < 300; q++) {
      for (const [c, label] of detrLabels) {
        const score = 1 / (1 + Math.exp(-(logits[q * classes + c] ?? 0)));

        if (score < minScore) continue;

        const box = (i: number) => (boxes[q * 4 + i] ?? 0) * size;
        const [cx, cy, w, h] = [box(0), box(1), box(2), box(3)];

        found.push({
          label,
          score,
          box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2],
        });
      }
    }

    return suppress(found);
  },
});

const detector =
  modelName === "yolox"
    ? yolox(416)
    : modelName === "rfdetr"
      ? rfdetr(384)
      : fail(`Unknown model ${modelName}`);

const floats = (data: SupportedTypedArray | undefined) =>
  data instanceof Float32Array ? data : fail("An output isn't float32");

const dims = [1, 3, detector.size, detector.size];

const loadStarted = performance.now();

const { addon: ov } = await import("openvino-node");
const core = new ov.Core();

process.stderr.write(
  `OpenVINO devices: ${core.getAvailableDevices().join(", ")}\n`,
);

// Fixed at the size it's fed, since the GPU runs dynamic shapes slowly
const model = await core.readModel(file);

if (model.isDynamic()) model.reshape(`[${dims.join(",")}]`);

const compiled = await core.compileModel(
  model,
  device,
  device === "CPU"
    ? { INFERENCE_NUM_THREADS: threads, PERFORMANCE_HINT: "LATENCY" }
    : { PERFORMANCE_HINT: "LATENCY" },
);

const request = compiled.createInferRequest();

const run = async (data: Float32Array) => {
  const result = await request.inferAsync([
    new ov.Tensor(ov.element.f32, dims, data),
  ]);

  return detector.outputs.map((name) => floats(result[name]?.getData()));
};

const loadMs = Math.round(performance.now() - loadStarted);

const size = detector.size;

const filter = detector.letterbox
  ? `fps=${fps},scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x727272`
  : `fps=${fps},scale=${size}:${size}`;

const ffmpeg = spawn(
  "ffmpeg",
  [
    "-loglevel",
    "error",
    "-rtsp_transport",
    "tcp",
    "-i",
    stream,
    "-an",
    "-vf",
    filter,
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "-",
  ],
  { stdio: ["ignore", "pipe", "inherit"] },
);

const frameBytes = size * size * 3;

/** CPU time of a process, in ms, from /proc. */
const processCpu = (pid: number | undefined) => {
  if (pid === undefined) return 0;

  try {
    const fields = readFileSync(`/proc/${pid}/stat`, "utf8")
      .split(") ")[1]
      ?.split(" ");

    return ((Number(fields?.[11]) + Number(fields?.[12])) * 1000) / 100;
  } catch {
    return 0;
  }
};

/** CPU time of a cgroup, in ms. */
const cgroupCpu = () => {
  if (options.cgroup === undefined) return 0;

  const stat = readFileSync(
    `/sys/fs/cgroup/${options.cgroup}/cpu.stat`,
    "utf8",
  );

  return Number(/usage_usec (\d+)/.exec(stat)?.[1] ?? 0) / 1000;
};

const percentile = (sorted: ReadonlyArray<number>, p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;

const round = (n: number) => Math.round(n * 10) / 10;

interface Window {
  frames: number;
  dropped: number;
  times: Array<number>;
  prepare: Array<number>;
  seen: Map<string, number>;
  wall: number;
  self: number;
  ffmpeg: number;
  kestrel: number;
}

const fresh = (): Window => ({
  frames: 0,
  dropped: 0,
  times: [],
  prepare: [],
  seen: new Map(),
  wall: performance.now(),
  self: process.cpuUsage().user / 1000 + process.cpuUsage().system / 1000,
  ffmpeg: processCpu(ffmpeg.pid),
  kestrel: cgroupCpu(),
});

let window = fresh();
const all: Array<number> = [];
const started = performance.now();

const report = (final: boolean) => {
  const wall = performance.now() - window.wall;
  const usage = process.cpuUsage();
  const self = usage.user / 1000 + usage.system / 1000;
  const sorted = window.times.toSorted((a, b) => a - b);

  const line = {
    final,
    model: modelName,
    device,
    stream: stream.replace(/^.*\//, ""),
    minutes: round((performance.now() - started) / 60000),
    loadMs,
    frames: window.frames,
    dropped: window.dropped,
    inferMs: {
      p50: round(percentile(sorted, 0.5)),
      p95: round(percentile(sorted, 0.95)),
      max: round(sorted.at(-1) ?? 0),
    },
    prepareMs: round(
      window.prepare.reduce((a, b) => a + b, 0) /
        Math.max(1, window.prepare.length),
    ),
    // Percent of one core, with the machine's cores alongside
    cpu: {
      trial: round(((self - window.self) / wall) * 100),
      ffmpeg: round(((processCpu(ffmpeg.pid) - window.ffmpeg) / wall) * 100),
      kestrel: round(((cgroupCpu() - window.kestrel) / wall) * 100),
      cores: availableParallelism(),
    },
    rssMb: Math.round(process.memoryUsage().rss / 1048576),
    seen: Object.fromEntries(window.seen),
    ...(final && {
      overall: (() => {
        const each = all.toSorted((a, b) => a - b);

        return {
          inferred: each.length,
          p50: round(percentile(each, 0.5)),
          p95: round(percentile(each, 0.95)),
          p99: round(percentile(each, 0.99)),
          max: round(each.at(-1) ?? 0),
        };
      })(),
    }),
  };

  process.stdout.write(`${JSON.stringify(line)}\n`);
  window = fresh();
};

let pending: Buffer = Buffer.alloc(0);
let latest: Buffer | null = null;
let busy = false;
let sampled = false;

const infer = async () => {
  while (latest !== null) {
    const frame = latest;
    latest = null;
    busy = true;

    const before = performance.now();
    const input = detector.toTensor(frame);
    const prepared = performance.now();
    const outputs = await run(input);
    const done = performance.now();

    window.prepare.push(prepared - before);
    window.times.push(done - prepared);
    all.push(done - prepared);

    const found = detector.decode(outputs);

    for (const each of found) {
      window.seen.set(each.label, (window.seen.get(each.label) ?? 0) + 1);
    }

    // One picture with what was found on it, to check the boxes by eye
    if (options.sample !== undefined && !sampled && found.length > 0) {
      sampled = true;
      writeFileSync(
        `${options.sample}.ppm`,
        Buffer.concat([Buffer.from(`P6\n${size} ${size}\n255\n`), frame]),
      );
      writeFileSync(`${options.sample}.json`, JSON.stringify(found));
    }

    busy = false;
  }
};

ffmpeg.stdout.on("data", (chunk: Buffer) => {
  pending = Buffer.concat([pending, chunk]);

  while (pending.length >= frameBytes) {
    const frame = pending.subarray(0, frameBytes);
    pending = pending.subarray(frameBytes);
    window.frames++;

    // One waiting picture at most: a newer one replaces it, as a detector would
    if (latest !== null) window.dropped++;
    latest = Buffer.from(frame);

    if (!busy) void infer();
  }
});

const timer = setInterval(() => report(false), every * 1000);

const stop = (code: number) => {
  clearInterval(timer);
  report(true);
  ffmpeg.kill("SIGTERM");
  process.exit(code);
};

ffmpeg.on("exit", (code) => {
  process.stderr.write(`ffmpeg ended with ${code}\n`);
  stop(1);
});

setTimeout(() => stop(0), seconds * 1000);

process.on("SIGINT", () => stop(130));

process.on("SIGTERM", () => stop(143));
