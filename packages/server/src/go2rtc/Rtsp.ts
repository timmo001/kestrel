/**
 * The RTSP gate: every camera's live streams over RTSP on the network, for
 * players that read a stream address, such as Home Assistant's. go2rtc's own
 * RTSP server takes one login and lets this machine in without any, so it
 * stays on 127.0.0.1 and this gate stands in front of it, on
 * `KESTREL_RTSP_PORT` (7383 by default). A connection signs in as a paired
 * device with Basic authentication, the device's id as the username and its
 * token as the password, so unpairing a device closes its streams too. Until
 * one does, each request is answered 401; once one does, the connection is
 * passed through to go2rtc both ways. RTSP sends the login in plain text, as
 * plain HTTP sends a bearer token. Only a server listening beyond this
 * machine opens it.
 *
 * @module
 */
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node-shared/NodeSocketServer";
import {
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  type Scope,
} from "effect";
import * as NetAddress from "effect/net/NetAddress";
import * as Socket from "effect/socket/Socket";
import type * as SocketServer from "effect/socket/SocketServer";
import { Devices } from "../Devices.ts";
import { loopback } from "../Identity.ts";
import { Go2rtc } from "./Go2rtc.ts";

/** How long a connection may wait between requests before it's signed in. */
const idle = Duration.seconds(30);

/** The longest request head taken, well past any real one. */
const longestHead = 8192;

const headEnd = "\r\n\r\n";

/** A login as Basic authentication carries it. */
export interface Login {
  readonly user: string;
  readonly password: string;
}

/** What a request's head says: its sequence number, and its login if it has one. */
export const readHead = (head: string) => {
  const lines = head.split("\r\n").slice(1);

  const header = (name: string) =>
    lines
      .find((line) => line.toLowerCase().startsWith(`${name}:`))
      ?.slice(name.length + 1)
      .trim();

  const basic = /^Basic\s+(\S+)$/i.exec(header("authorization") ?? "");

  const decoded =
    basic?.[1] === undefined
      ? undefined
      : Buffer.from(basic[1], "base64").toString("utf8");

  const colon = decoded?.indexOf(":") ?? -1;

  return {
    cseq: header("cseq") ?? "0",
    login:
      decoded === undefined || colon === -1
        ? undefined
        : { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) },
  };
};

const unauthorized = (cseq: string) =>
  `RTSP/1.0 401 Unauthorized\r\nCSeq: ${cseq}\r\nWWW-Authenticate: Basic realm="Kestrel"\r\n\r\n`;

/** One player's connection: answered 401 until it signs in, then passed through. */
const session = (
  socket: Socket.Socket,
  options: {
    readonly upstream: number;
    readonly signIn: (login: Login) => Effect.Effect<boolean>;
  },
) =>
  Effect.gen(function* () {
    const pull = yield* Socket.readerBytes(socket);
    const writer = yield* socket.writer;
    let buffered = Buffer.alloc(0);

    for (;;) {
      const end = buffered.indexOf(headEnd);

      if (end === -1) {
        if (buffered.length > longestHead) return;

        const chunks = yield* pull.pipe(Effect.timeout(idle), Effect.option);

        if (Option.isNone(chunks)) return;

        buffered = Buffer.concat([buffered, ...chunks.value]);
        continue;
      }

      const head = readHead(buffered.subarray(0, end).toString("latin1"));

      if (head.login === undefined || !(yield* options.signIn(head.login))) {
        yield* writer.write(unauthorized(head.cseq));
        buffered = buffered.subarray(end + headEnd.length);
        continue;
      }

      // go2rtc lets this machine in without a login, so the signed-in
      // request goes on as it came
      const upstream = yield* NodeSocket.makeNet({
        host: "127.0.0.1",
        port: options.upstream,
      });

      const toUpstream = yield* upstream.writer;
      const fromUpstream = yield* Socket.readerBytes(upstream);

      yield* toUpstream.write(buffered);

      return yield* Effect.raceFirst(
        Effect.forever(pull.pipe(Effect.flatMap(toUpstream.writeAll))),
        Effect.forever(fromUpstream.pipe(Effect.flatMap(writer.writeAll))),
      );
    }
  }).pipe(Effect.scoped, Effect.ignore);

/** Listens for players on `port` until the scope closes, passing signed-in ones through to `upstream`. */
export const serve = Effect.fnUntraced(function* (options: {
  readonly port: number;
  readonly host: string;
  readonly upstream: number;
  readonly signIn: (login: Login) => Effect.Effect<boolean>;
}): Effect.fn.Return<number, SocketServer.SocketServerError, Scope.Scope> {
  const server = yield* NodeSocketServer.make({
    port: options.port,
    host: options.host,
  });

  yield* server
    .run((socket) => session(socket, options))
    .pipe(Effect.forkScoped);

  return NetAddress.isInetAddress(server.address) ? server.address.port : 0;
});

export class Rtsp extends Context.Service<
  Rtsp,
  {
    /** The port the gate listens on, or none when it's off. */
    readonly port: Option.Option<number>;
  }
>()("@timmo001/kestrel-server/go2rtc/Rtsp") {
  static readonly layer = (options: {
    readonly hostname: string;
    readonly port: number;
    readonly ingressPort?: number | undefined;
  }) =>
    Layer.effect(
      Rtsp,
      Effect.gen(function* () {
        if (loopback.has(options.hostname)) {
          return Rtsp.of({ port: Option.none() });
        }

        const port = yield* Config.Int("KESTREL_RTSP_PORT").pipe(
          Config.withDefault(7383),
        );

        // The gate starts first, so it would take the port from the server
        if (port === options.port || port === options.ingressPort) {
          yield* Effect.logWarning(
            `Live streams aren't served over RTSP, as port ${port} is the server's own; set KESTREL_RTSP_PORT to another`,
          );

          return Rtsp.of({ port: Option.none() });
        }

        const go2rtc = yield* Go2rtc;
        const devices = yield* Devices;

        const listening = yield* serve({
          port,
          host: options.hostname,
          upstream: go2rtc.rtspPort,
          // The device named must be the one its token signs in as, and one
          // that only sees pictures gets no live stream
          signIn: (login) =>
            devices
              .authenticate(login.password)
              .pipe(
                Effect.map((signedIn) =>
                  Option.exists(
                    signedIn,
                    (each) =>
                      each.id === login.user && each.scope !== "pictures",
                  ),
                ),
              ),
        }).pipe(
          Effect.tap((listened) =>
            Effect.logInfo(
              `Serving live streams over RTSP on port ${listened}`,
            ),
          ),
          Effect.map(Option.some),
          Effect.catch((error) =>
            Effect.logWarning(
              `Live streams can't be served over RTSP on port ${port}: ${error.message}`,
            ).pipe(Effect.as(Option.none<number>())),
          ),
        );

        return Rtsp.of({ port: listening });
      }),
    );
}
