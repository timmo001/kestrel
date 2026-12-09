/**
 * Web Push to phones and browsers, by Groundwork's push contract: the
 * VAPID key and subscription routes, and sending a payload to the
 * subscriptions of the clients an alert is for. The keys and subscriptions
 * are kept in a file only this user can read, so they survive a restart.
 * Each subscription keeps the paired device that made it, so unpairing the
 * device drops it.
 *
 * @module
 */
import {
  PushSubscription,
  decodePushSubscription,
  decodePushUnsubscribe,
  pushRoutes,
  type PushPayload,
} from "@timmo001/groundwork-pwa/push";
import {
  Cause,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
} from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import * as webPush from "web-push";
import { Devices } from "./Devices.ts";
import { stateFolder } from "./Folders.ts";

/** A subscription, with the paired device that made it, where one did. */
const Kept = Schema.Struct({
  ...PushSubscription.fields,
  device: Schema.optionalKey(Schema.String),
});

interface Kept extends Schema.Schema.Type<typeof Kept> {}

const Stored = Schema.Struct({
  vapid: Schema.Struct({ publicKey: Schema.String, privateKey: Schema.String }),
  subscriptions: Schema.Array(Kept),
});

interface Stored extends Schema.Schema.Type<typeof Stored> {}

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));

/** A push service answers 404 or 410 for a subscription that's gone. */
const isGone = ({ cause }: Cause.UnknownError) =>
  cause instanceof webPush.WebPushError &&
  (cause.statusCode === 404 || cause.statusCode === 410);

/** A client with a push subscription. */
export interface PushClient {
  readonly client: string;
  /** The paired device that subscribed it, or `null` from this machine with no sign-in. */
  readonly device: string | null;
}

/**
 * How the push service handles a push. `high` urgency reaches a sleeping
 * phone at once, where `normal`, the default, can wait for it to wake, and
 * lets the Android app start work from it. `ttl` is how many seconds the
 * push service keeps trying a phone that's off before giving up; four weeks
 * by default.
 */
export interface SendOptions {
  readonly urgency?: webPush.Urgency;
  readonly ttl?: number;
}

export class Push extends Context.Service<
  Push,
  {
    /** Sends a payload to these clients' subscriptions, dropping the ones that are gone. */
    readonly send: (
      payload: PushPayload,
      clients: ReadonlyArray<string>,
      options?: SendOptions,
    ) => Effect.Effect<void>;
    /** The clients with a subscription. */
    readonly clients: Effect.Effect<ReadonlyArray<PushClient>>;
    /** Drops the subscriptions a device made, once it's unpaired. */
    readonly forget: (device: string) => Effect.Effect<void>;
    /** The push contract's routes. */
    readonly routes: Layer.Layer<never, never, HttpRouter.HttpRouter>;
  }
>()("@timmo001/kestrel-server/Push") {
  static readonly layer = Layer.effect(
    Push,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const devices = yield* Devices;
      const directory = yield* stateFolder;

      const file = path.join(directory, "push.json");

      const loaded = yield* fs.readFileString(file).pipe(
        Effect.map(decodeStored),
        Effect.orElseSucceed(() => Option.none<Stored>()),
      );

      const state = yield* Ref.make<Stored>(
        Option.getOrElse(loaded, () => ({
          vapid: webPush.generateVAPIDKeys(),
          subscriptions: [],
        })),
      );

      const save = Effect.gen(function* () {
        yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

        yield* fs.writeFileString(file, JSON.stringify(yield* Ref.get(state)), {
          mode: 0o600,
        });
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            `Couldn't save the push subscriptions: ${error.message}`,
          ),
        ),
      );

      if (Option.isNone(loaded)) yield* save;

      const { vapid } = yield* Ref.get(state);

      webPush.setVapidDetails(
        "https://github.com/timmo001/kestrel",
        vapid.publicKey,
        vapid.privateKey,
      );

      /** Keeps the subscriptions that pass, saving when any went. */
      const keep = (passes: (subscription: Kept) => boolean) =>
        Effect.gen(function* () {
          const dropped = yield* Ref.modify(state, (stored) => {
            const kept = stored.subscriptions.filter(passes);

            return [
              kept.length < stored.subscriptions.length,
              { vapid: stored.vapid, subscriptions: kept },
            ];
          });

          if (dropped) yield* save;
        });

      const send = Effect.fn("Push.send")(function* (
        payload: PushPayload,
        clients: ReadonlyArray<string>,
        options: SendOptions = {},
      ) {
        const { subscriptions } = yield* Ref.get(state);
        const body = JSON.stringify(payload);

        // web-push's own defaults stand for what isn't given
        const request: webPush.RequestOptions = {
          urgency: options.urgency,
          TTL: options.ttl,
        };

        const gone = yield* Effect.forEach(
          subscriptions.filter((subscription) =>
            clients.includes(subscription.client.id),
          ),
          (subscription) =>
            Effect.tryPromise(() =>
              webPush.sendNotification(subscription, body, request),
            ).pipe(
              Effect.as(Option.none<string>()),
              Effect.catch((error) =>
                isGone(error)
                  ? Effect.succeed(Option.some(subscription.endpoint))
                  : Effect.logWarning(
                      `A push to ${subscription.client.name} didn't send`,
                    ).pipe(Effect.as(Option.none<string>())),
              ),
            ),
          { concurrency: 4 },
        ).pipe(Effect.map((results) => results.flatMap(Option.toArray)));

        if (gone.length > 0) {
          yield* keep((subscription) => !gone.includes(subscription.endpoint));
        }
      });

      const clients = Ref.get(state).pipe(
        Effect.map(({ subscriptions }) =>
          subscriptions.map((subscription): PushClient => ({
            client: subscription.client.id,
            device: subscription.device ?? null,
          })),
        ),
      );

      const forget = Effect.fn("Push.forget")(function* (device: string) {
        yield* keep((subscription) => subscription.device !== device);
      });

      const noContent = HttpServerResponse.empty({ status: 204 });
      const badRequest = HttpServerResponse.empty({ status: 400 });

      const routes = Layer.mergeAll(
        HttpRouter.add("GET", `/${pushRoutes.vapidKey}`, () =>
          Effect.succeed(
            HttpServerResponse.jsonUnsafe({ publicKey: vapid.publicKey }),
          ),
        ),
        HttpRouter.add("POST", `/${pushRoutes.subscriptions}`, (request) =>
          Effect.gen(function* () {
            const subscription = decodePushSubscription(yield* request.text);

            if (subscription === undefined) return badRequest;

            const device = yield* devices.askedBy(request);

            const kept: Kept = Option.match(device, {
              onNone: () => subscription,
              onSome: (id) => ({
                endpoint: subscription.endpoint,
                keys: subscription.keys,
                client: subscription.client,
                device: id,
              }),
            });

            // One subscription per client: a new one replaces its last
            yield* Ref.update(state, (stored) => ({
              vapid: stored.vapid,
              subscriptions: [
                ...stored.subscriptions.filter(
                  (each) => each.client.id !== subscription.client.id,
                ),
                kept,
              ],
            }));

            yield* save;

            return noContent;
          }).pipe(Effect.orElseSucceed(() => badRequest)),
        ),
        HttpRouter.add("DELETE", `/${pushRoutes.subscriptions}`, (request) =>
          Effect.gen(function* () {
            const unsubscribe = decodePushUnsubscribe(yield* request.text);

            if (unsubscribe === undefined) return badRequest;

            yield* keep(
              (subscription) => subscription.endpoint !== unsubscribe.endpoint,
            );

            return noContent;
          }).pipe(Effect.orElseSucceed(() => badRequest)),
        ),
      );

      return Push.of({ send, clients, forget, routes });
    }),
  );
}
