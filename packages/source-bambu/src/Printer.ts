/**
 * The one connection Kestrel keeps to a printer's own MQTT broker, on port
 * 8883 with its LAN access code: what the printer reports, merged and kept
 * for anything in this package to read or follow, and its light to switch.
 * It's reopened with backoff when it drops, apart from the camera feed, so
 * neither can take the other down. Its certificate is the printer's own, so
 * it isn't checked, only read for the serial number its topics are named
 * by, which is never logged.
 *
 * @module
 */
import {
  Cause,
  Clock,
  Deferred,
  Duration,
  Effect,
  Option,
  Queue,
  Redacted,
  Schedule,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { randomUUID } from "node:crypto";
import { connect } from "node:tls";
import {
  connectPacket,
  disconnectPacket,
  packetReader,
  packetType,
  pingPacket,
  publishPacket,
  readMessage,
  subscribePacket,
  type Packet,
} from "./Mqtt.ts";
import {
  cancelled,
  finishedAt,
  lightNames,
  lightOn,
  mergeReport,
  printStatus,
  readPrinterMessage,
  refusedLight,
  saysProgress,
  type Report,
} from "./Report.ts";

const mqttPort = 8883;

/** How long it has to answer as the connection opens. */
const openingTime = Duration.seconds(10);

/** How many seconds apart the printer is promised something, and when it's sent. */
const keepAlive = 30;
const pingEvery = Duration.seconds(25);

/** How long it can go without sending anything before the connection is reopened. */
const quietFor = Duration.seconds(60);

/**
 * The least time between asking for a full report, in milliseconds. Asking
 * more often slows P1 and A1 printers down, even as they print.
 */
const fullReportEvery = 5 * 60_000;

/** How long a refused login waits, so a wrong access code doesn't hammer the printer. */
const refusedWait = Duration.seconds(60);

/** A connection that lasts this long, in milliseconds, starts the waits from the shortest again. */
const settledAfter = 60_000;

const shortestWait = Duration.seconds(2);

const retry = Schedule.min([
  Schedule.exponential(shortestWait),
  Schedule.spaced(Duration.seconds(30)),
]);

/** How long the printer has to report its light changed. */
const lightTime = Duration.seconds(5);

/** How long a closing connection has to send its goodbye, in milliseconds. */
const goodbyeTime = 1000;

/** The connection stopped or something asked of the printer failed, and why. */
export class PrinterError extends Schema.TaggedError<PrinterError>()(
  "PrinterError",
  {
    message: Schema.String,
    /** Whether it turned down the access code. */
    refused: Schema.Boolean.pipe(
      Schema.withConstructorDefault(Effect.succeed(false)),
    ),
  },
) {}

export interface PrinterState {
  readonly connected: boolean;
  /** Why it isn't connected; `null` while it is, or before it's been tried. */
  readonly error: string | null;
  /**
   * Everything it's reported, merged and kept through a lost connection, so
   * check `connected` too. Empty until its first report.
   */
  readonly report: Report;
  /**
   * Whether it's said how its print is going since it connected. A full
   * report can be minutes away after a quick reconnect, and what's kept from
   * before could be of a print that's over.
   */
  readonly progressHeard: boolean;
  /** When its print finished, in milliseconds; `null` when it hasn't, or that isn't known. */
  readonly finishedAt: number | null;
  /** Whether someone cancelled its last print, which it reports as failed. */
  readonly cancelled: boolean;
}

/** A serial number: letters and digits alone, so it can't widen the topic it goes in. */
const readSerial = Schema.decodeUnknownOption(
  Schema.String.check(Schema.isPattern(/^[0-9A-Za-z]{8,32}$/)),
);

export interface PrinterOptions {
  /** What to call it in the log. */
  readonly name: string;
  readonly host: string;
  readonly port?: number;
  readonly accessCode: Redacted.Redacted;
  /** Its serial number, for a printer whose certificate doesn't say. */
  readonly serial?: string | undefined;
}

/** A printer's connection, kept open for as long as the scope lasts. */
export const connectPrinter = Effect.fnUntraced(function* (
  options: PrinterOptions,
) {
  const { name } = options;

  const state = yield* SubscriptionRef.make<PrinterState>({
    connected: false,
    error: null,
    report: {},
    progressHeard: false,
    finishedAt: null,
    cancelled: false,
  });

  /** One at a time, so two presses can't be taken for each other's. */
  const switching = yield* Semaphore.make(1);

  let sequence = 0;
  let fullReportAt = Number.NEGATIVE_INFINITY;

  /** Sends a command on the connection that's open now. */
  let send: ((kind: string, command: Report) => void) | null = null;

  /** The light command waiting on the printer, and where to say it refused. */
  let asked: {
    readonly ids: Set<string>;
    readonly refusal: Deferred.Deferred<never, PrinterError>;
  } | null = null;

  const nextId = () => {
    sequence += 1;

    return String(sequence);
  };

  const open = Effect.gen(function* () {
    const incoming = yield* Queue.unbounded<Uint8Array, PrinterError>();

    const fail = (message: string) =>
      Queue.failCauseUnsafe(
        incoming,
        Cause.fail(new PrinterError({ message })),
      );

    let opened = false;

    const socket = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const opening = connect({
          host: options.host,
          port: options.port ?? mqttPort,
          rejectUnauthorized: false,
          // Some printers never answer a TLS 1.3 handshake
          maxVersion: "TLSv1.2",
        });

        opening.on("data", (chunk: Uint8Array) =>
          Queue.offerUnsafe(incoming, chunk),
        );
        opening.on("error", () =>
          fail(opened ? "dropped its connection" : "can't be reached"),
        );
        opening.on("close", () => fail("closed its connection"));

        return opening;
      }),
      (closing) =>
        // Nothing waits here: a printer that's gone never takes the goodbye,
        // and cleanup can't be interrupted
        Effect.sync(() => {
          if (!closing.writable || closing.connecting) {
            closing.destroy();

            return;
          }

          const giveUp = setTimeout(() => closing.destroy(), goodbyeTime);

          closing.once("close", () => clearTimeout(giveUp));
          closing.end(disconnectPacket());
        }),
    );

    yield* Effect.callback<void>((resume) => {
      socket.once("secureConnect", () => resume(Effect.void));
    }).pipe(
      // Taking from the queue only ends here by failing, as nothing's asked yet
      Effect.raceFirst(Queue.take(incoming).pipe(Effect.asVoid)),
      Effect.timeoutOrElse({
        duration: openingTime,
        orElse: () =>
          Effect.fail(new PrinterError({ message: "can't be reached" })),
      }),
    );

    opened = true;

    return { socket, incoming };
  });

  const session = Effect.gen(function* () {
    const { socket, incoming } = yield* open;

    const found = readSerial(options.serial).pipe(
      Option.orElse(() => readSerial(socket.getPeerCertificate().subject?.CN)),
    );

    if (Option.isNone(found)) {
      return yield* new PrinterError({
        message: "didn't say its serial number, so add it in Settings",
      });
    }

    const serial = found.value.toUpperCase();
    const reports = `device/${serial}/report`;
    const read = packetReader();
    const waiting: Array<Packet> = [];

    const write = (packet: Uint8Array) => {
      socket.write(packet);
    };

    const publish = (kind: string, command: Report) =>
      write(
        publishPacket(
          `device/${serial}/request`,
          JSON.stringify({ [kind]: command }),
        ),
      );

    const next = Effect.gen(function* () {
      for (;;) {
        const packet = waiting.shift();

        if (packet !== undefined) return packet;

        const { packets, problem } = read(
          yield* Queue.take(incoming).pipe(
            Effect.timeoutOrElse({
              duration: quietFor,
              orElse: () =>
                Effect.fail(new PrinterError({ message: "stopped answering" })),
            }),
          ),
        );

        if (problem !== null) {
          return yield* new PrinterError({ message: problem });
        }

        waiting.push(...packets);
      }
    });

    const handle = Effect.fnUntraced(function* (packet: Packet) {
      if (packet.type !== packetType.publish) return;

      const message = readMessage(packet);

      if (message === null) return;

      if (message.answer !== null) write(message.answer);

      if (message.topic !== reports) return;

      const said = readPrinterMessage(message.message);

      if (Option.isNone(said)) return;

      const { print, system } = said.value;

      const refused = refusedLight(system);

      if (
        asked !== null &&
        Option.isSome(refused) &&
        asked.ids.has(refused.value)
      ) {
        yield* Deferred.fail(
          asked.refusal,
          new PrinterError({ message: "turned down switching its light" }),
        );
      }

      if (print !== undefined) {
        const at = yield* Clock.currentTimeMillis;

        yield* SubscriptionRef.update(state, (known) => {
          const report = mergeReport(known.report, print);

          return {
            ...known,
            report,
            progressHeard: known.progressHeard || saysProgress(print),
            finishedAt: finishedAt(known, report, at),
            cancelled: cancelled(known, print),
          };
        });
      }
    });

    /** The next packet of a type, handling any reports that come before it. */
    const answer = (type: number) =>
      Effect.gen(function* () {
        for (;;) {
          const packet = yield* next;

          if (packet.type === type) return packet;

          yield* handle(packet);
        }
      }).pipe(
        Effect.timeoutOrElse({
          duration: openingTime,
          orElse: () =>
            Effect.fail(new PrinterError({ message: "didn't answer" })),
        }),
      );

    const login = connectPacket({
      client: `kestrel-${randomUUID().slice(0, 8)}`,
      user: "bblp",
      password: Redacted.value(options.accessCode),
      keepAlive,
    });

    socket.write(login, () => login.fill(0));

    const code = (yield* answer(packetType.connectAnswer)).body[1];

    if (code !== 0) {
      const refused = code === 4 || code === 5;

      return yield* new PrinterError({
        message: refused
          ? "turned down its access code"
          : "wouldn't take a connection",
        refused,
      });
    }

    write(subscribePacket(1, reports));

    // The answer is the packet's id, then the topic's: 0x80 turns it down
    if (((yield* answer(packetType.subscribeAnswer)).body[2] ?? 0x80) >= 0x80) {
      return yield* new PrinterError({ message: "wouldn't send its reports" });
    }

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        send = publish;
      }),
      () =>
        Effect.sync(() => {
          send = null;
        }),
    );

    yield* SubscriptionRef.update(state, (known) => ({
      ...known,
      connected: true,
      error: null,
    }));

    yield* Effect.logInfo(`${name} is reporting its state`);

    yield* Effect.sync(() => write(pingPacket())).pipe(
      Effect.delay(pingEvery),
      Effect.forever,
      Effect.forkScoped,
    );

    // Asked for once per connection, late after a quick reconnect. Until
    // then what it last reported stands, with any changes it sends
    yield* Effect.gen(function* () {
      const since = (yield* Clock.currentTimeMillis) - fullReportAt;

      yield* Effect.sleep(Math.max(0, fullReportEvery - since));

      fullReportAt = yield* Clock.currentTimeMillis;

      publish("pushing", {
        sequence_id: nextId(),
        command: "pushall",
        version: 1,
        push_target: 1,
      });
    }).pipe(Effect.forkScoped);

    for (;;) yield* handle(yield* next);
  }).pipe(Effect.scoped);

  yield* Effect.gen(function* () {
    const openedAt = yield* Clock.currentTimeMillis;

    yield* session.pipe(
      Effect.tapError((error) =>
        Effect.gen(function* () {
          const before = yield* SubscriptionRef.get(state);

          yield* SubscriptionRef.set(state, {
            ...before,
            connected: false,
            error: error.message,
            progressHeard: false,
          });

          // Once per problem, not once per try
          if (before.error !== error.message) {
            yield* Effect.logWarning(
              `${name}'s state and light aren't available: it ${error.message}`,
            );
          }
        }),
      ),
      Effect.catch((error) =>
        Effect.gen(function* () {
          if (error.refused) return yield* Effect.sleep(refusedWait);

          const lasted = (yield* Clock.currentTimeMillis) - openedAt;

          return lasted < settledAfter
            ? yield* error
            : yield* Effect.sleep(shortestWait);
        }),
      ),
    );
  }).pipe(Effect.retry(retry), Effect.forever, Effect.forkScoped);

  const unavailable = (
    { connected, error }: PrinterState,
    unsaid = "hasn't said whether its light is on yet",
  ) =>
    new PrinterError({
      message: connected ? unsaid : (error ?? "isn't connected yet"),
    });

  /** Whether its light is on, from what it last reported. */
  const light = SubscriptionRef.get(state).pipe(
    Effect.flatMap((now) =>
      Option.match(now.connected ? lightOn(now.report) : Option.none(), {
        onNone: () => Effect.fail(unavailable(now)),
        onSome: Effect.succeed,
      }),
    ),
  );

  /** Switches its light, done once the printer reports it. */
  const setLight = (on: boolean) =>
    Effect.gen(function* () {
      yield* light;

      const { report } = yield* SubscriptionRef.get(state);
      const refusal = yield* Deferred.make<never, PrinterError>();
      const ids = new Set<string>();

      asked = { ids, refusal };

      for (const node of lightNames(report)) {
        const id = nextId();

        ids.add(id);

        // The times only matter for flashing, but it wants them every time
        send?.("system", {
          sequence_id: id,
          command: "ledctrl",
          led_node: node,
          led_mode: on ? "on" : "off",
          led_on_time: 500,
          led_off_time: 500,
          loop_times: 0,
          interval_time: 0,
        });
      }

      yield* SubscriptionRef.changes(state).pipe(
        Stream.mapEffect((now) =>
          now.connected
            ? Effect.succeed(lightOn(now.report))
            : Effect.fail(unavailable(now)),
        ),
        Stream.filter((now) => Option.contains(now, on)),
        Stream.runHead,
        Effect.raceFirst(Deferred.await(refusal)),
        Effect.timeoutOrElse({
          duration: lightTime,
          orElse: () =>
            Effect.fail(
              new PrinterError({ message: "didn't switch its light" }),
            ),
        }),
      );

      return on;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          asked = null;
        }),
      ),
      switching.withPermits(1),
    );

  /** How its print is going, from what it's reported since it connected. */
  const status = Effect.gen(function* () {
    const now = yield* SubscriptionRef.get(state);
    const at = yield* Clock.currentTimeMillis;

    return yield* Option.match(
      now.connected && now.progressHeard
        ? printStatus(now, at)
        : Option.none(),
      {
        onNone: () => Effect.fail(unavailable(now, "hasn't said yet")),
        onSome: Effect.succeed,
      },
    );
  });

  return {
    /** What it reports, to read now or follow with `SubscriptionRef.changes`. */
    state,
    light,
    setLight,
    status,
  };
});
