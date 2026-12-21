/**
 * Checks a connection the device has hung up on still closes, against a
 * stand-in device that logs the client in, then hangs up partway through a
 * replay. Cleanup that waits on the dead socket never ends, and holds up
 * whatever opened the connection.
 */
import { expect, test } from "bun:test";
import { Effect, Redacted, Stream } from "effect";
import { encodeFrame, frameDecoder, MessageClass } from "./Codec.ts";
import { connect } from "./Session.ts";

const encoder = new TextEncoder();

/** Accepts any login, and hangs up after the first piece of a replay. */
const device = () => {
  // Only one client connects, so one decoder will do
  const decode = frameDecoder();

  return Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (socket, chunk) => {
        for (const frame of decode(chunk).frames) {
          const reply = encodeFrame({
            cmd: frame.cmd,
            channel: frame.channel,
            message: frame.message,
            status: 200,
            messageClass: MessageClass.plain,
            payload: encoder.encode("<body><nonce>nonce</nonce></body>"),
          });

          if (frame.cmd === 5) socket.end(reply);
          else socket.write(reply);
        }
      },
    },
  });
};

test("a connection the device hung up on still closes", async () => {
  const server = device();

  const replayThenClose = Effect.gen(function* () {
    const session = yield* connect({
      host: "127.0.0.1",
      port: server.port,
      username: Redacted.make("device"),
      password: Redacted.make("token"),
    });

    const error = yield* session
      .replay({ channel: 0, file: "recording" })
      .pipe(Stream.runDrain, Effect.flip);

    // The hang only shows once the socket has finished closing
    yield* Effect.sleep("200 millis");

    return error._tag;
  }).pipe(Effect.scoped);

  // Timed from outside Effect, whose own timeout would wait for the cleanup
  const outcome = await Promise.race([
    Effect.runPromise(replayThenClose),
    Bun.sleep(4000).then(() => "still open"),
  ]);

  server.stop(true);

  expect(outcome).toBe("ConnectionClosed");
}, 10_000);
