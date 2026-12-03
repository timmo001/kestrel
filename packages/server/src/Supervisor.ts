/**
 * Offers the server to Home Assistant when it runs as the Home Assistant
 * app, through the Supervisor's discovery, so the Kestrel integration sets
 * itself up without a pairing code. It pairs a `home-assistant` device for
 * itself, keeping its token in `home-assistant.token` in the state folder so
 * it's the same each start, and hands Home Assistant the server's address
 * and that token. The app and Home Assistant share the host's network, so
 * the address is this machine's own. It only runs where the Supervisor
 * started it: with `SUPERVISOR_SOCKET`, its socket for this app, or else
 * `SUPERVISOR_TOKEN` over its address.
 *
 * @module
 */
import {
  Config,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schedule,
} from "effect";
import { Devices } from "./Devices.ts";
import { Identity } from "./Identity.ts";

/** The discovery service the app lists in its config, and the integration's domain. */
const service = "kestrel";

const retry = Schedule.exponential(Duration.seconds(2)).pipe(
  Schedule.upTo({ duration: Duration.minutes(2) }),
);

export const layer = (options: { readonly port: number }) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const socket = yield* Config.option(Config.String("SUPERVISOR_SOCKET"));
      const token = yield* Config.option(Config.Redacted("SUPERVISOR_TOKEN"));

      if (Option.isNone(socket) && Option.isNone(token)) return;

      const devices = yield* Devices;
      const identity = yield* Identity;

      const own = yield* devices.own(
        "home-assistant",
        "Home Assistant",
        "home-assistant.token",
      );

      const body = JSON.stringify({
        service,
        config: {
          url: `http://127.0.0.1:${options.port}`,
          id: identity.id,
          device: own.device.id,
          token: own.token,
        },
      });

      const init: BunFetchRequestInit = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      };

      // The socket names the app, so it needs no token
      if (Option.isSome(socket)) {
        init.unix = socket.value;
      } else if (Option.isSome(token)) {
        init.headers = {
          "content-type": "application/json",
          authorization: `Bearer ${Redacted.value(token.value)}`,
        };
      }

      // In the background, so a Supervisor slow to answer doesn't hold up the server
      yield* Effect.tryPromise(async () => {
        const response = await fetch("http://supervisor/discovery", init);

        if (!response.ok) {
          throw new Error(`the Supervisor answered ${response.status}`);
        }
      }).pipe(
        Effect.retry(retry),
        Effect.tap(() =>
          Effect.logInfo("Offered the server to Home Assistant"),
        ),
        Effect.catch((error) =>
          Effect.logWarning(
            `Couldn't offer the server to Home Assistant: ${error.message}`,
          ),
        ),
        Effect.forkScoped,
      );
    }),
  );
