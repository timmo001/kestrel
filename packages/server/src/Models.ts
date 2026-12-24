/**
 * The files Kestrel's detector and search need and don't ship with, as most
 * never turn them on: YOLOX-Tiny, SigLIP's two halves, its vocabulary and
 * OpenVINO's runtime for this machine. The detector's download the first
 * time a camera has detection on, and search's text half while search is on,
 * to `detect/` in the state folder. Each is checked against a SHA-256 pinned
 * here; one that doesn't match is deleted, not used.
 *
 * @module
 */
import { createHash } from "node:crypto";

import { Effect, FileSystem, Path, Schema, Semaphore, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { stateFolder } from "./Folders.ts";

/** YOLOX-Tiny as ONNX, from YOLOX's own release, Apache 2.0. */
const model = {
  name: "yolox_tiny.onnx",
  url: "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx",
  sha256: "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7",
};

/** The revision of SigLIP's export for transformers.js that's used. */
const siglip =
  "https://huggingface.co/Xenova/siglip-base-patch16-224/resolve/4649052661e53c7000355844105f8a1792088239";

/** SigLIP base's image half as ONNX in fp16, Google's model, Apache 2.0. */
const parcelModel = {
  name: "siglip-base-patch16-224-vision-fp16.onnx",
  url: `${siglip}/onnx/vision_model_fp16.onnx`,
  sha256: "7287a8e9cbf4f2eedd66e8dc5cf584be03108f4e4a24331879ac6ef7ac7c878f",
};

/** Its text half, which search reads words with. */
const textModel = {
  name: "siglip-base-patch16-224-text-fp16.onnx",
  url: `${siglip}/onnx/text_model_fp16.onnx`,
  sha256: "ebffbfd71ae11b3f9df5233095815953f44b02ca241c317722edd8c49a9de0f6",
};

/** And the vocabulary that cuts the words for it. */
const tokenizer = {
  name: "siglip-base-patch16-224-tokenizer.json",
  url: `${siglip}/tokenizer.json`,
  sha256: "4a17c975210be5ab4c36b47d8dae4eefb866dbfb1e676e394aad85dc30a3ae08",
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

const unavailable = (error: { readonly message: string }) =>
  error instanceof DetectorFilesUnavailable
    ? error
    : new DetectorFilesUnavailable({ message: error.message });

const platform = `${process.platform}-${process.arch}`;

/** Whether OpenVINO's runtime is had for this machine. */
export const supported = runtimes.has(platform);

/** Where the files go, on a machine that can run them. */
const filesFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(yield* stateFolder, "detect");

  if (!supported) {
    return yield* new DetectorFilesUnavailable({
      message: `Detection doesn't run on ${platform} yet`,
    });
  }

  yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });

  return folder;
});

/** One at a time, as detection and search can both want the runtime at once. */
const unpacking = Semaphore.makeUnsafe(1);

/** OpenVINO's runtime in the folder, downloaded and unpacked if it isn't. */
const runtimeIn = Effect.fnUntraced(
  function* (folder: string, purpose: "detection" | "search") {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const runtime = path.join(folder, `openvino-${openvino}-${platform}`);

    // Unpacked beside it, then moved into place, so it's there whole or not at all
    if (yield* fs.exists(path.join(runtime, "ov_node_addon.node"))) {
      return runtime;
    }

    yield* Effect.logInfo(`Downloading OpenVINO ${openvino} for ${purpose}`);

    const archive = yield* download(
      runtimeUrl(process.platform, process.arch),
      runtimes.get(platform) ?? "",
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

    return runtime;
  },
  (effect) => unpacking.withPermit(effect),
);

/** Where the detector's files are, downloading any that aren't there yet. */
export const detectorFiles = Effect.fn("Models.detectorFiles")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* filesFolder;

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
    const runtime = yield* runtimeIn(folder, "detection");

    return { model: modelFile, parcels: parcelsFile, runtime };
  },
  Effect.provide(FetchHttpClient.layer),
  Effect.mapError(unavailable),
);

/**
 * Where search's text half is, downloading any of it that isn't there yet.
 * The model is large, so it's written as it arrives, to a file beside it
 * that takes its name once it's whole and matches.
 */
export const searchFiles = Effect.fn("Models.searchFiles")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const http = yield* HttpClient.HttpClient;
    const folder = yield* filesFolder;

    const fileIn = Effect.fnUntraced(function* (each: typeof model) {
      const file = path.join(folder, each.name);
      const partial = `${file}.partial`;

      const kept = yield* fs.stream(file).pipe(
        Stream.runFold(
          () => createHash("sha256"),
          (hash, chunk) => hash.update(chunk),
        ),
        Effect.map((hash) => hash.digest("hex") === each.sha256),
        Effect.orElseSucceed(() => false),
      );

      if (kept) return file;

      yield* Effect.logInfo(`Downloading ${each.name} for search`);

      yield* fs.remove(file, { force: true });

      const hash = createHash("sha256");

      yield* Stream.unwrap(
        http.get(each.url).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.map((response) => response.stream),
        ),
      ).pipe(
        Stream.tap((chunk) => Effect.sync(() => hash.update(chunk))),
        Stream.run(fs.sink(partial)),
        Effect.timeout("1 hour"),
      );

      if (hash.digest("hex") !== each.sha256) {
        yield* fs.remove(partial, { force: true });

        return yield* new DetectorFilesUnavailable({
          message: `${each.url} doesn't match its pinned SHA-256, so it wasn't used`,
        });
      }

      yield* fs.rename(partial, file);

      return file;
    });

    const tokenizerFile = yield* fileIn(tokenizer);
    const modelFile = yield* fileIn(textModel);
    const runtime = yield* runtimeIn(folder, "search");

    return { model: modelFile, tokenizer: tokenizerFile, runtime };
  },
  Effect.provide(FetchHttpClient.layer),
  Effect.mapError(unavailable),
);
