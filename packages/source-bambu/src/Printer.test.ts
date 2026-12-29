/**
 * The printer's connection against a small TLS broker. A wrong access code
 * must not hammer the printer, whose firmware has restarted under quick
 * reconnects, and a print's progress is only given while it's current.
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
import { createServer, type TLSSocket } from "node:tls";
import {
  packetReader,
  packetType,
  publishPacket,
  type Packet,
} from "./Mqtt.ts";
import { connectPrinter, type PrinterState } from "./Printer.ts";
import { mergeReport, type Report } from "./Report.ts";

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

/** A broker that does as `answer` says with each packet it's sent, and its port. */
const broker = Effect.fnUntraced(function* (
  answer: (socket: TLSSocket, packet: Packet) => void,
) {
  const tls = yield* certificate;

  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createServer(tls, (socket) => {
        const read = packetReader();

        socket.on("error", () => socket.destroy());

        socket.on("data", (chunk) => {
          for (const packet of read(chunk).packets) answer(socket, packet);
        });
      }),
    ),
    (closing) => Effect.sync(() => closing.close()),
  );

  yield* Effect.callback<void>((resume) => {
    server.listen(0, "127.0.0.1", () => resume(Effect.void));
  });

  return (yield* readAddress(server.address())).port;
});

/** A broker that turns every login down, adding each to `logins`. */
const refusingBroker = Effect.gen(function* () {
  const logins = yield* Queue.unbounded<"login">();

  const port = yield* broker((socket, packet) => {
    if (packet.type !== packetType.connect) return;

    // Not authorized
    socket.end(Uint8Array.of(0x20, 2, 0, 5));
    Queue.offerUnsafe(logins, "login");
  });

  return { logins, port };
});

/**
 * A printer that's connected to and has sent its full report, `say` to have
 * it report something more, done once that's been read, and `drop` to have
 * it close the connection.
 */
const reportingPrinter = Effect.fnUntraced(function* (full: Report) {
  let open: TLSSocket | null = null;
  let said = 0;

  const publish = (print: Report) =>
    open?.write(
      publishPacket("device/FAKE00000000001/report", JSON.stringify({ print })),
    );

  const port = yield* broker((socket, packet) => {
    if (packet.type === packetType.connect) {
      open = socket;
      socket.write(Uint8Array.of(0x20, 2, 0, 0));
    } else if (packet.type === packetType.subscribe) {
      socket.write(Uint8Array.of(0x90, 3, 0, 1, 0));
    } else if (packet.type === packetType.publish) {
      // All it's asked for here is the full report
      publish(full);
    }
  });

  const printer = yield* connectPrinter({
    name: "Printer",
    host: "127.0.0.1",
    port,
    accessCode: Redacted.make("right"),
  });

  const until = (ready: (state: PrinterState) => boolean) =>
    SubscriptionRef.changes(printer.state).pipe(
      Stream.filter(ready),
      Stream.runHead,
    );

  yield* until((state) => state.progressHeard);

  return {
    printer,
    until,
    say: (print: Report) =>
      Effect.suspend(() => {
        said += 1;

        const id = said;

        publish(mergeReport(print, { said: id }));

        return until((state) => state.report["said"] === id);
      }),
    drop: Effect.suspend(() => {
      open?.destroy();

      return until((state) => !state.connected);
    }),
    /** Its state and progress now. */
    now: printer.status.pipe(
      Effect.map(({ values }) => values.slice(0, 2).map(({ value }) => value)),
    ),
  };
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

test("a finished print is said for an hour, or until the next one starts", () =>
  Effect.gen(function* () {
    const { say, now } = yield* reportingPrinter({
      gcode_state: "RUNNING",
      mc_percent: 99,
    });

    /** Passes minutes with the printer still talking, as a silent one is dropped. */
    const pass = (minutes: number) =>
      TestClock.adjust("30 seconds").pipe(
        Effect.andThen(say({ bed_temper: 25 })),
        Effect.repeat({ times: minutes * 2 - 1 }),
      );

    const finish = say({ gcode_state: "FINISH", mc_percent: 100 });

    yield* finish;
    yield* pass(59);
    expect(yield* now).toEqual(["finished", 100]);

    yield* pass(1);
    expect(yield* now).toEqual(["idle", null]);

    yield* say({ gcode_state: "PREPARE" });
    expect(yield* now).toEqual(["preparing", null]);

    yield* say({ gcode_state: "RUNNING", mc_percent: 0 });
    yield* finish;
    expect(yield* now).toEqual(["finished", 100]);

    yield* say({ gcode_state: "PREPARE" });
    expect(yield* now).toEqual(["preparing", null]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(services, TestClock.layer())),
    Effect.runPromise,
  ));

test("a print that had finished before Kestrel started isn't taken for a new one", () =>
  Effect.gen(function* () {
    const { now } = yield* reportingPrinter({ gcode_state: "FINISH" });

    expect(yield* now).toEqual(["idle", null]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(services, TestClock.layer())),
    Effect.runPromise,
  ));

test("a cancelled print is idle, and the next one can still fail", () =>
  Effect.gen(function* () {
    const { say, now } = yield* reportingPrinter({
      gcode_state: "RUNNING",
      mc_percent: 64,
      print_error: 0,
    });

    // The error can come before the state does, and is gone soon after
    yield* say({ print_error: 50_348_044 });
    expect(yield* now).toEqual(["running", 64]);

    yield* say({ gcode_state: "FAILED" });
    yield* say({ print_error: 0 });
    expect(yield* now).toEqual(["idle", null]);

    yield* say({ gcode_state: "PREPARE" });
    yield* say({ gcode_state: "RUNNING", mc_percent: 3 });
    yield* say({ gcode_state: "FAILED", print_error: 117_473_286 });
    expect(yield* now).toEqual(["failed", null]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(services, TestClock.layer())),
    Effect.runPromise,
  ));

test("no old progress is given while it's out of touch, or before it's said more", () =>
  Effect.gen(function* () {
    const { say, now, drop, until } = yield* reportingPrinter({
      gcode_state: "RUNNING",
      mc_percent: 64,
    });

    const problem = now.pipe(
      Effect.flip,
      Effect.map(({ message }) => message),
    );

    expect(yield* now).toEqual(["running", 64]);

    yield* drop;
    expect(yield* problem).toBe("closed its connection");

    // Real time, for the wait before it tries again to begin
    yield* TestClock.withLive(Effect.sleep("50 millis"));
    yield* TestClock.adjust("2 seconds");
    yield* until((state) => state.connected);
    expect(yield* problem).toBe("hasn't said yet");

    yield* say({ bed_temper: 55 });
    expect(yield* problem).toBe("hasn't said yet");

    yield* say({ mc_percent: 65 });
    expect(yield* now).toEqual(["running", 65]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(services, TestClock.layer())),
    Effect.runPromise,
  ));
