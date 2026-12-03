/**
 * Checks the RTSP gate keeps go2rtc to signed-in players: a request without
 * a login, or with one that doesn't sign in, is answered 401 and never
 * reaches go2rtc, and one that signs in is passed through.
 */
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node-shared/NodeSocketServer";
import { expect, test } from "bun:test";
import { Effect, Ref } from "effect";
import * as NetAddress from "effect/net/NetAddress";
import * as Socket from "effect/socket/Socket";
import { serve } from "./Rtsp.ts";

const decoder = new TextDecoder();

const request = (login?: string) =>
  [
    "OPTIONS rtsp://127.0.0.1/cam RTSP/1.0",
    "CSeq: 2",
    ...(login === undefined ? [] : [`Authorization: Basic ${btoa(login)}`]),
    "",
    "",
  ].join("\r\n");

/** Sends each request in turn on one connection, reading one reply after each. */
const exchange = (requests: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    // Stands in for go2rtc: keeps what reaches it and answers each chunk
    const reached = yield* Ref.make("");

    const upstream = yield* NodeSocketServer.make({
      port: 0,
      host: "127.0.0.1",
    });

    yield* upstream
      .run((socket) =>
        Effect.gen(function* () {
          const pull = yield* Socket.readerBytes(socket);
          const writer = yield* socket.writer;

          for (;;) {
            const chunks = yield* pull;

            for (const chunk of chunks) {
              yield* Ref.update(reached, (all) => all + decoder.decode(chunk));
            }

            yield* writer.write("RTSP/1.0 200 OK\r\nCSeq: 2\r\n\r\n");
          }
        }).pipe(Effect.scoped, Effect.ignore),
      )
      .pipe(Effect.forkScoped);

    const port = yield* serve({
      port: 0,
      host: "127.0.0.1",
      upstream: NetAddress.isInetAddress(upstream.address)
        ? upstream.address.port
        : 0,
      signIn: (login) =>
        Effect.succeed(login.user === "device" && login.password === "token"),
    });

    const client = yield* NodeSocket.makeNet({ host: "127.0.0.1", port });
    const writer = yield* client.writer;
    const pull = yield* Socket.readerBytes(client);
    const replies: Array<string> = [];

    for (const each of requests) {
      yield* writer.write(each);
      replies.push(
        (yield* pull).map((chunk) => decoder.decode(chunk)).join(""),
      );
    }

    return { replies, reached: yield* Ref.get(reached) };
  }).pipe(Effect.scoped, Effect.runPromise);

test("a request without a working login gets 401 and never reaches go2rtc", async () => {
  const result = await exchange([request(), request("device:wrong")]);

  expect(result.replies[0]).toStartWith("RTSP/1.0 401 Unauthorized");
  expect(result.replies[0]).toContain("CSeq: 2");
  expect(result.replies[0]).toContain(
    'WWW-Authenticate: Basic realm="Kestrel"',
  );
  expect(result.replies[1]).toStartWith("RTSP/1.0 401 Unauthorized");
  expect(result.reached).toBe("");
});

test("a request that signs in is passed through to go2rtc", async () => {
  const result = await exchange([request(), request("device:token")]);

  expect(result.replies[0]).toStartWith("RTSP/1.0 401 Unauthorized");
  expect(result.replies[1]).toStartWith("RTSP/1.0 200 OK");
  expect(result.reached).toBe(request("device:token"));
});
