/**
 * The printer's connection against a small TLS broker that turns every
 * login down: a wrong access code must not hammer the printer, whose
 * firmware has restarted under quick reconnects.
 */
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { expect, test } from "bun:test";
import {
  Effect,
  FileSystem,
  Layer,
  Option,
  Queue,
  Redacted,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { createServer } from "node:tls";
import { packetReader, packetType } from "./Mqtt.ts";
import { connectPrinter } from "./Printer.ts";

const services = NodeChildProcessSpawner.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
);

/** A certificate named by a made-up serial number, as a printer's is. */
const certificate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const folder = yield* fs.makeTempDirectoryScoped();
  const key = `${folder}/key.pem`;
  const cert = `${folder}/cert.pem`;

  const args = `req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=FAKE00000000001 -keyout ${key} -out ${cert}`;

  const code = yield* spawner.exitCode(
    ChildProcess.make("openssl", args.split(" ")),
  );

  expect(Number(code)).toBe(0);

  return {
    key: yield* fs.readFileString(key),
    cert: yield* fs.readFileString(cert),
  };
});

const readAddress = Schema.decodeUnknownEffect(
  Schema.Struct({ port: Schema.Int }),
);

/** A broker that turns every login down, adding each to `logins`. */
const refusingBroker = Effect.gen(function* () {
  const logins = yield* Queue.unbounded<"login">();
  const tls = yield* certificate;

  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createServer(tls, (socket) => {
        const read = packetReader();

        socket.on("error", () => socket.destroy());

        socket.on("data", (chunk) => {
          for (const packet of read(chunk).packets) {
            if (packet.type !== packetType.connect) continue;

            // Not authorized
            socket.end(Uint8Array.of(0x20, 2, 0, 5));
            Queue.offerUnsafe(logins, "login");
          }
        });
      }),
    ),
    (closing) => Effect.sync(() => closing.close()),
  );

  yield* Effect.callback<void>((resume) => {
    server.listen(0, "127.0.0.1", () => resume(Effect.void));
  });

  return { logins, port: (yield* readAddress(server.address())).port };
});

test("a refused login waits a minute before it tries again", () =>
  Effect.gen(function* () {
    const { logins, port } = yield* refusingBroker;

    const printer = yield* connectPrinter({
      name: "Printer",
      host: "127.0.0.1",
      port,
      accessCode: Redacted.make("wrong"),
    });

    yield* Queue.take(logins);

    const refused = yield* SubscriptionRef.changes(printer.state).pipe(
      Stream.filter((state) => state.error !== null),
      Stream.runHead,
    );

    expect(Option.map(refused, (state) => state.error)).toEqual(
      Option.some("turned down its access code"),
    );

    yield* TestClock.adjust("59 seconds");
    // Real time, as another login would come over a real socket
    yield* TestClock.withLive(Effect.sleep("200 millis"));
    expect(yield* Queue.size(logins)).toBe(0);

    yield* TestClock.adjust("1 second");
    yield* Queue.take(logins);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(services, TestClock.layer())),
    Effect.runPromise,
  ));
