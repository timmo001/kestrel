/**
 * The devices paired with the server, and how they pair. A device pairs once
 * with a one-time code, good for five minutes, and gets a token of its own;
 * only the token's SHA-256 hash is kept, in `devices.json` in the state
 * folder, which only this user can read. Ten wrong codes in five minutes
 * cancel every open one, so a code can't be guessed.
 *
 * Whoever can read the state folder owns the server: `owner.token` there
 * signs in as the owner, for `kestrel pair` on the same machine. Delete it
 * and restart to make a new one.
 *
 * @module
 */
import { createHash, randomBytes } from "node:crypto";
import {
  Clock,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
} from "effect";
import type { Cookies, HttpServerRequest } from "effect/http";
import { pairingUrl } from "@timmo001/groundwork-pwa/pairing";
import {
  Device,
  PairingRefused,
  sessionCookie,
  UnknownDevice,
  type DeviceKind,
  type DeviceScope,
  type PairingCode,
  type PairRequest,
} from "./Api.ts";
import { ownerTokenFile, stateFolder } from "./Folders.ts";
import { Identity } from "./Identity.ts";
import { saver } from "./StateFile.ts";

/** Crockford's base32: no I, L, O or U, so a code reads back without mix-ups. */
const codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const codeLife = 5 * 60_000;

/** Wrong codes allowed in `codeLife` before every open code is cancelled. */
const triesAllowed = 10;

/** How stale a device's last use gets before it's saved again. */
const lastSeenEvery = 10 * 60_000;

/** The owner, who signs in with `owner.token`. */
export const ownerId = "owner";

/** A new code: eight characters, each from a whole byte, so none is likelier. */
const newCode = () =>
  Array.from(randomBytes(8), (byte) => codeAlphabet[byte % 32]).join("");

/** A code as typed, read the way Crockford's base32 reads: any case, O as 0, I and L as 1, no dashes or spaces. */
export const readCode = (typed: string) =>
  typed
    .toUpperCase()
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1")
    .replace(/[^0-9A-Z]/g, "");

const newToken = () => randomBytes(32).toString("base64url");

/** What's kept of a token. */
export const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

const StoredDevice = Schema.Struct({
  ...Device.fields,
  token: Schema.String,
});

interface StoredDevice extends Schema.Schema.Type<typeof StoredDevice> {}

const Stored = Schema.Struct({ devices: Schema.Array(StoredDevice) });

interface Stored extends Schema.Schema.Type<typeof Stored> {}

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));

/** Who a token signs in as. */
export interface SignedIn {
  readonly id: string;
  readonly name: string;
  readonly kind: DeviceKind | "owner";
  /** Left out, it's `full`. */
  readonly scope?: DeviceScope | undefined;
}

/** A device as the API shows it, without its hashes. */
const publicDevice = (device: StoredDevice): Device => ({
  id: device.id,
  name: device.name,
  kind: device.kind,
  pairedAt: device.pairedAt,
  lastSeen: device.lastSeen,
  scope: device.scope,
});

const refused = (message: string) => new PairingRefused({ message });

/** The token a request signs in with: its bearer token, else its cookie. */
export const tokenOf = (request: HttpServerRequest.HttpServerRequest) => {
  const bearer = /^Bearer\s+(\S+)$/i.exec(
    request.headers["authorization"] ?? "",
  );

  return bearer?.[1] ?? request.cookies[sessionCookie];
};

/**
 * The window's cookie: kept from scripts, sent on links from other sites
 * but not their forms, and only over HTTPS when the request came that way,
 * since a browser drops a secure cookie set over plain HTTP.
 */
export const cookieOptions = (
  request: HttpServerRequest.HttpServerRequest,
): Cookies.Cookie["options"] => ({
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  maxAge: "400 days",
  secure: request.headers["x-forwarded-proto"] === "https",
});

export class Devices extends Context.Service<
  Devices,
  {
    /** A new one-time code for another device to pair with. */
    readonly code: Effect.Effect<PairingCode>;
    /** Uses a code up, pairing a device, and returns its token. */
    readonly pair: (
      request: PairRequest,
    ) => Effect.Effect<
      { readonly device: Device; readonly token: string },
      PairingRefused
    >;
    /** Who a token or cookie signs in as, if anyone. */
    readonly authenticate: (
      token: string,
    ) => Effect.Effect<Option.Option<SignedIn>>;
    /** The id of the device a request signs in as, if any: none from this machine when it's trusted without a token. */
    readonly askedBy: (
      request: HttpServerRequest.HttpServerRequest,
    ) => Effect.Effect<Option.Option<string>>;
    readonly list: Effect.Effect<ReadonlyArray<Device>>;
    /**
     * A device the server pairs for itself, to hand to a program it trusts,
     * such as Home Assistant when it runs as the Home Assistant app. Its
     * token is kept in `file` in the state folder, so it's the same each
     * start; a new device is paired, without a code, when there's none or
     * its device was unpaired.
     */
    readonly own: (
      kind: DeviceKind,
      name: string,
      file: string,
    ) => Effect.Effect<{ readonly device: Device; readonly token: string }>;
    /** Unpairs a device, so its token stops working. */
    readonly revoke: (id: string) => Effect.Effect<void, UnknownDevice>;
  }
>()("@timmo001/kestrel-server/Devices") {
  static readonly layer = Layer.effect(
    Devices,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const identity = yield* Identity;
      const directory = yield* stateFolder;
      const file = path.join(directory, "devices.json");
      const ownerFile = yield* ownerTokenFile;

      yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

      // Made once and kept, so `kestrel pair` reads the same one
      const ownerToken = yield* fs.readFileString(ownerFile).pipe(
        Effect.map((text) => text.trim()),
        Effect.filterOrFail((text) => text.length > 0),
        Effect.catch(() => {
          const token = newToken();

          return fs
            .writeFileString(ownerFile, `${token}\n`, { mode: 0o600 })
            .pipe(Effect.as(token));
        }),
      );

      const ownerHash = hashOf(ownerToken);

      const loaded = yield* fs.readFileString(file).pipe(
        Effect.map(decodeStored),
        Effect.orElseSucceed(() => Option.none<Stored>()),
      );

      const state = yield* Ref.make<Stored>(
        Option.getOrElse(loaded, () => ({ devices: [] })),
      );

      // Each open code, with when it runs out
      const pending = yield* Ref.make(new Map<string, number>());
      const wrong = yield* Ref.make<ReadonlyArray<number>>([]);

      const save = (yield* saver(file, Ref.get(state))).pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            `Couldn't save the paired devices: ${error.message}`,
          ),
        ),
      );

      /** Adds an open code, dropping the ones past their time. */
      const open = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const code = newCode();
        const expires = now + codeLife;

        yield* Ref.update(pending, (codes) => {
          const kept = new Map([...codes].filter(([, until]) => until > now));

          kept.set(code, expires);

          return kept;
        });

        return { code, expires };
      });

      /**
       * Uses an open code up. A wrong one counts towards cancelling every
       * open code, so guessing gets nowhere.
       */
      const useCode = Effect.fnUntraced(function* (typed: string) {
        const now = yield* Clock.currentTimeMillis;
        const code = readCode(typed);

        // Checked and used up in one step, so two can't both use it
        const used = yield* Ref.modify(pending, (all) => {
          const until = all.get(code);

          if (until === undefined || until <= now) return [false, all];

          const kept = new Map(all);

          kept.delete(code);

          return [true, kept];
        });

        if (used) return;

        const recent = [
          ...(yield* Ref.get(wrong)).filter((at) => at > now - codeLife),
          now,
        ];

        if (recent.length >= triesAllowed) {
          yield* Ref.set(pending, new Map());
          yield* Ref.set(wrong, []);
          yield* Effect.logWarning(
            "Cancelled every open pairing code after too many wrong ones",
          );
        } else {
          yield* Ref.set(wrong, recent);
        }

        return yield* refused("That code is wrong, used or out of time");
      });

      const code = Effect.gen(function* () {
        const { code: made, expires } = yield* open;

        // Groundwork's pairing link, the code in the fragment so it never
        // reaches a request log
        const linkAt = (url: string) =>
          pairingUrl({ service: `${url}/pair`, code: made }, "fragment");

        return {
          code: made,
          expires: new Date(expires).toISOString(),
          link: Option.getOrUndefined(Option.map(identity.url, linkAt)),
          remoteLink: Option.getOrUndefined(
            Option.map(identity.remoteUrl, linkAt),
          ),
        };
      }).pipe(Effect.withSpan("Devices.code"));

      const pair = Effect.fn("Devices.pair")(function* (request: PairRequest) {
        // Before the code is used up, so it still pairs something else
        if (request.scope === "pictures" && request.kind === "browser") {
          return yield* refused("A browser can't pair to only see pictures");
        }

        yield* useCode(request.code);

        const token = newToken();
        const now = new Date(yield* Clock.currentTimeMillis).toISOString();

        const device: StoredDevice = {
          id: randomBytes(9).toString("base64url"),
          name: request.name,
          kind: request.kind,
          pairedAt: now,
          lastSeen: now,
          scope: request.scope,
          token: hashOf(token),
        };

        yield* Ref.update(state, (stored) => ({
          devices: [...stored.devices, device],
        }));

        yield* save;
        yield* Effect.logInfo(`Paired ${device.name} (${device.kind})`);

        return { device: publicDevice(device), token };
      });

      const authenticate = Effect.fn("Devices.authenticate")(function* (
        token: string,
      ) {
        const hash = hashOf(token);
        const stored = yield* Ref.get(state);

        if (hash === ownerHash) {
          return Option.some<SignedIn>({
            id: ownerId,
            name: identity.name,
            kind: "owner",
          });
        }

        const device = stored.devices.find((each) => each.token === hash);

        if (device === undefined) return Option.none<SignedIn>();

        const now = yield* Clock.currentTimeMillis;

        if (
          device.lastSeen === undefined ||
          Date.parse(device.lastSeen) < now - lastSeenEvery
        ) {
          const lastSeen = new Date(now).toISOString();

          yield* Ref.update(state, (all) => ({
            devices: all.devices.map((each) =>
              each.id === device.id ? { ...each, lastSeen } : each,
            ),
          }));

          yield* save;
        }

        return Option.some<SignedIn>({
          id: device.id,
          name: device.name,
          kind: device.kind,
          scope: device.scope,
        });
      });

      const list = Ref.get(state).pipe(
        Effect.map((stored) => stored.devices.map(publicDevice)),
      );

      const own = Effect.fn("Devices.own")(function* (
        kind: DeviceKind,
        name: string,
        file: string,
      ) {
        const at = path.join(directory, file);

        const kept = yield* fs.readFileString(at).pipe(
          Effect.map((text) => text.trim()),
          Effect.option,
        );

        const stored = yield* Ref.get(state);

        const found = Option.flatMap(kept, (token) =>
          Option.fromUndefinedOr(
            stored.devices.find((each) => each.token === hashOf(token)),
          ).pipe(Option.map((device) => ({ device, token }))),
        );

        if (Option.isSome(found)) {
          return {
            device: publicDevice(found.value.device),
            token: found.value.token,
          };
        }

        const token = newToken();
        const now = new Date(yield* Clock.currentTimeMillis).toISOString();

        const device: StoredDevice = {
          id: randomBytes(9).toString("base64url"),
          name,
          kind,
          pairedAt: now,
          lastSeen: now,
          token: hashOf(token),
        };

        yield* Ref.update(state, (all) => ({
          devices: [...all.devices, device],
        }));

        yield* save;

        yield* fs
          .writeFileString(at, `${token}\n`, { mode: 0o600 })
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning(
                `Couldn't keep ${name}'s token, so it pairs again next start: ${error.message}`,
              ),
            ),
          );

        yield* Effect.logInfo(`Paired ${name} (${kind}) for itself`);

        return { device: publicDevice(device), token };
      });

      const revoke = Effect.fn("Devices.revoke")(function* (id: string) {
        // Found and taken out in one step, so a pairing meanwhile isn't lost
        const device = yield* Ref.modify(state, (stored) => [
          stored.devices.find((each) => each.id === id),
          { devices: stored.devices.filter((each) => each.id !== id) },
        ]);

        if (device === undefined) {
          return yield* new UnknownDevice({
            message: `No paired device has the id ${id}`,
          });
        }

        yield* save;
        yield* Effect.logInfo(`Unpaired ${device.name} (${device.kind})`);
      });

      const askedBy = (request: HttpServerRequest.HttpServerRequest) => {
        const token = tokenOf(request);

        return token === undefined
          ? Effect.succeed(Option.none<string>())
          : authenticate(token).pipe(
              Effect.map(Option.map((signedIn) => signedIn.id)),
            );
      };

      return Devices.of({
        code,
        pair,
        authenticate,
        askedBy,
        list,
        own,
        revoke,
      });
    }),
  );
}
