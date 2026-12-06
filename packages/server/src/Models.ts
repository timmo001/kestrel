/**
 * The files Kestrel's detector needs and doesn't ship with, as most never
 * turn detection on: YOLOX-Tiny, SigLIP's image half for the parcel look,
 * and OpenVINO's runtime for this machine. Each downloads the first time a
 * camera has detection on, to `detect/` in the state folder, and is checked
 * against a SHA-256 pinned here; one that doesn't match is deleted, not
 * used.
 *
 * @module
 */
import { createHash } from "node:crypto";

import { Effect, FileSystem, Path, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { stateFolder } from "./Folders.ts";

/** YOLOX-Tiny as ONNX, from YOLOX's own release, Apache 2.0. */
const model = {
  name: "yolox_tiny.onnx",
  url: "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx",
  sha256: "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7",
};

/**
 * SigLIP base's image half as ONNX in fp16, Google's model, Apache 2.0, as
 * exported for transformers.js at a pinned revision.
 */
const parcelModel = {
  name: "siglip-base-patch16-224-vision-fp16.onnx",
  url: "https://huggingface.co/Xenova/siglip-base-patch16-224/resolve/4649052661e53c7000355844105f8a1792088239/onnx/vision_model_fp16.onnx",
  sha256: "7287a8e9cbf4f2eedd66e8dc5cf584be03108f4e4a24331879ac6ef7ac7c878f",
};

/** The openvino-node release whose runtime the detector loads, Apache 2.0. */
const openvino = "2026.5.0";

/** OpenVINO's runtime for Node's SHA-256, by platform and architecture. */
const runtimes = new Map([
  [
    "linux-x64",
    "6f8a14f414924f86799190bb4fe8f7f60b5d9ed9870438ced67df4f4252a840c",
  ],
  [
    "linux-arm64",
    "032e87133e5b9d47e70c8b78a7f501d63e3d5dca3f7147ec4b95d6baa6c54d0e",
  ],
  [
    "win32-x64",
    "9bc4bc435e81e3420d8be9ecafff5ebe40bae62955d281e83df9b932fc018d81",
  ],
]);

const runtimeUrl = (platform: string, arch: string) =>
  `https://storage.openvinotoolkit.org/repositories/openvino/nodejs_bindings/${openvino}/${platform}/openvino_nodejs_bindings_${platform}_${openvino}_${arch}.tar.gz`;

/** A file the detector needs couldn't be had. */
export class DetectorFilesUnavailable extends Schema.TaggedError<DetectorFilesUnavailable>()(
  "DetectorFilesUnavailable",
  { message: Schema.String },
) {}

const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

const download = Effect.fnUntraced(function* (url: string, expected: string) {
  const http = yield* HttpClient.HttpClient;

  const bytes = yield* http.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.arrayBuffer),
    Effect.map((buffer) => new Uint8Array(buffer)),
    Effect.mapError(
      (error) =>
        new DetectorFilesUnavailable({
          message: `Couldn't download ${url}: ${error.message}`,
        }),
    ),
  );

  if (sha256(bytes) !== expected) {
    return yield* new DetectorFilesUnavailable({
      message: `${url} doesn't match its pinned SHA-256, so it wasn't used`,
    });
  }

  return bytes;
});

/** Where the detector's files are, downloading any that aren't there yet. */
export const detectorFiles = Effect.fn("Models.detectorFiles")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const folder = path.join(yield* stateFolder, "detect");
    const key = `${process.platform}-${process.arch}`;
    const pinned = runtimes.get(key);

    if (pinned === undefined) {
      return yield* new DetectorFilesUnavailable({
        message: `Detection doesn't run on ${key} yet`,
      });
    }

    yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });

    /** A model in the folder, downloaded where it isn't there whole. */
    const modelIn = Effect.fnUntraced(function* (each: typeof model) {
      const file = path.join(folder, each.name);

      // Read back and checked each start, so a damaged file is fetched again
      const kept = yield* fs.readFile(file).pipe(
        Effect.map((bytes) => sha256(bytes) === each.sha256),
        Effect.orElseSucceed(() => false),
      );

      if (!kept) {
        yield* Effect.logInfo(`Downloading ${each.name} for detection`);

        yield* fs.remove(file, { force: true });

        yield* fs.writeFile(file, yield* download(each.url, each.sha256));
      }

      return file;
    });

    const modelFile = yield* modelIn(model);
    const parcelsFile = yield* modelIn(parcelModel);

    const runtime = path.join(folder, `openvino-${openvino}-${key}`);

    // Unpacked beside it, then moved into place, so it's there whole or not at all
    if (!(yield* fs.exists(path.join(runtime, "ov_node_addon.node")))) {
      yield* Effect.logInfo(`Downloading OpenVINO ${openvino} for detection`);

      const archive = yield* download(
        runtimeUrl(process.platform, process.arch),
        pinned,
      );

      const partial = `${runtime}.partial`;
      const file = `${runtime}.tar.gz`;

      yield* fs.remove(partial, { recursive: true, force: true });
      yield* fs.remove(runtime, { recursive: true, force: true });
      yield* fs.makeDirectory(partial, { recursive: true });
      yield* fs.writeFile(file, archive);

      const code = yield* spawner
        .spawn(
          ChildProcess.make("tar", ["-xzf", file, "-C", partial], {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
          }),
        )
        .pipe(
          Effect.flatMap((handle) => handle.exitCode),
          Effect.scoped,
        );

      yield* fs.remove(file, { force: true });

      if (code !== 0) {
        return yield* new DetectorFilesUnavailable({
          message: `Couldn't unpack OpenVINO: tar exited with code ${code}`,
        });
      }

      yield* fs.rename(partial, runtime);
    }

    return { model: modelFile, parcels: parcelsFile, runtime };
  },
  Effect.provide(FetchHttpClient.layer),
  Effect.mapError((error) =>
    error instanceof DetectorFilesUnavailable
      ? error
      : new DetectorFilesUnavailable({ message: error.message }),
  ),
);
