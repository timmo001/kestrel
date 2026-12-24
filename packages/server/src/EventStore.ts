/**
 * Every source's events, and those Kestrel's detector finds, kept on disk so
 * they outlast a restart and any past day can be read back: one
 * `events/YYYY-MM-DD.jsonl` in the state folder for each day, by the event's
 * own date, or the server's when the source gave no time. It keeps 30 days,
 * up to 50 MB, dropping the oldest days first, so a noisy camera can't fill
 * a small machine's disk.
 *
 * @module
 */
import {
  CameraEvent,
  type LocalDate,
  type Source,
} from "@timmo001/kestrel-core";
import {
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PubSub,
  Ref,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { stateFolder } from "./Folders.ts";
import { Sources } from "./Sources.ts";

/** How many days it keeps. */
const keepDays = 30;

/** The most the days take in all, in bytes. */
const keepBytes = 50 * 1024 * 1024;

/** How many of the newest events it keeps in memory. */
const keptRecent = 200;

/** How often it drops days past keeping. */
const pruneEvery = Duration.hours(1);

const dayFile = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

const decodeEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(CameraEvent),
);

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** This machine's calendar day at a moment. */
export const localDate = (at: Date): LocalDate =>
  `${at.getFullYear()}-${twoDigits(at.getMonth() + 1)}-${twoDigits(at.getDate())}`;

/** The day an event is filed under. */
const dayOf = (event: CameraEvent): LocalDate =>
  event.time?.slice(0, 10) ?? localDate(new Date(event.receivedAt));

const parseLines = (text: string) =>
  text
    .split("\n")
    .flatMap((line) => (line === "" ? [] : Option.toArray(decodeEvent(line))));

const newestFirst = (a: CameraEvent, b: CameraEvent) =>
  b.receivedAt.localeCompare(a.receivedAt);

export class EventStore extends Context.Service<
  EventStore,
  {
    /** Every source's events as they arrive, following the sources as a save changes them. */
    readonly live: Stream.Stream<CameraEvent>;
    /** The newest events, newest first. */
    readonly recent: Effect.Effect<Array<CameraEvent>>;
    /** The days it keeps, oldest first. */
    readonly days: Effect.Effect<Array<LocalDate>>;
    /** A day's events, newest first. */
    readonly day: (date: LocalDate) => Effect.Effect<Array<CameraEvent>>;
    /** Keeps and passes on an event that came from Kestrel itself, such as its detector. */
    readonly publish: (event: CameraEvent) => Effect.Effect<void>;
    /**
     * What has started and not ended, as the event that started it: what
     * the detector found, in each zone, and what sources report, such as a
     * camera's motion, so a client that connects late knows what's going on.
     */
    readonly active: Effect.Effect<Array<CameraEvent>>;
  }
>()("@timmo001/kestrel-server/EventStore") {
  static readonly layer = Layer.effect(
    EventStore,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sources = yield* Sources;
      const directory = path.join(yield* stateFolder, "events");

      const fileOf = (date: LocalDate) => path.join(directory, `${date}.jsonl`);

      const warn = (error: { readonly message: string }) =>
        Effect.logWarning(`Couldn't keep the events: ${error.message}`);

      /** The day files, oldest first. */
      const days = fs.readDirectory(directory).pipe(
        Effect.map((names) =>
          names.flatMap((name) => dayFile.exec(name)?.[1] ?? []).toSorted(),
        ),
        Effect.orElseSucceed((): Array<LocalDate> => []),
      );

      const day = (date: LocalDate) =>
        fs.readFileString(fileOf(date)).pipe(
          Effect.map((text) => parseLines(text).toReversed()),
          Effect.orElseSucceed((): Array<CameraEvent> => []),
        );

      /** Drops days past 30, then the oldest past 50 MB, keeping the newest. */
      const prune = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const cutoff = localDate(new Date(now - keepDays * 86_400_000));
        const all = yield* days;
        const old = all.filter((date) => date < cutoff);
        const left = all.filter((date) => date >= cutoff);

        const sizes = yield* Effect.forEach(left, (date) =>
          fs.stat(fileOf(date)).pipe(
            Effect.map((info) => Number(info.size)),
            Effect.orElseSucceed(() => 0),
          ),
        );

        let bytes = sizes.reduce((sum, size) => sum + size, 0);
        let from = 0;

        while (bytes > keepBytes && from < left.length - 1) {
          bytes -= sizes[from] ?? 0;
          from += 1;
        }

        yield* Effect.forEach(
          [...old, ...left.slice(0, from)],
          (date) => fs.remove(fileOf(date)).pipe(Effect.catch(warn)),
          { discard: true },
        );
      });

      yield* prune;

      // The newest days, read back until there are enough
      const loaded: Array<CameraEvent> = [];

      for (const date of (yield* days).toReversed()) {
        if (loaded.length >= keptRecent) break;

        loaded.push(...(yield* day(date)));
      }

      const recent = yield* Ref.make(
        loaded.toSorted(newestFirst).slice(0, keptRecent),
      );

      const hub = yield* PubSub.unbounded<CameraEvent>();
      const writing = yield* Semaphore.make(1);

      const active = yield* Ref.make(new Map<string, CameraEvent>());

      const keep = (event: CameraEvent) =>
        Effect.gen(function* () {
          yield* Ref.update(recent, (list) =>
            [event, ...list].slice(0, keptRecent),
          );

          // The detector's tracks by number, and what a source reports
          // without one by kind, each in its zone
          if (event.camera !== null && event.active !== null) {
            const key = `${event.camera}#${event.track ?? event.kind}#${event.zone ?? ""}`;

            yield* Ref.update(active, (map) => {
              const next = new Map(map);

              if (event.active === true) next.set(key, event);
              else next.delete(key);

              return next;
            });
          }

          yield* fs
            .makeDirectory(directory, { recursive: true, mode: 0o700 })
            .pipe(
              Effect.andThen(
                fs.writeFileString(
                  fileOf(dayOf(event)),
                  `${JSON.stringify(event)}\n`,
                  { flag: "a", mode: 0o600 },
                ),
              ),
              Effect.catch(warn),
            );

          yield* PubSub.publish(hub, event);
        }).pipe((effect) => writing.withPermit(effect));

      const eventsOf = (all: ReadonlyArray<Source>) =>
        all.flatMap((source) =>
          source.events === undefined ? [] : [source.events.live],
        );

      // Follows the sources as a save changes them, whether or not a page listens
      yield* sources.changes.pipe(
        Stream.switchMap((all) =>
          Stream.mergeAll(eventsOf(all), { concurrency: "unbounded" }),
        ),
        Stream.runForEach(keep),
        Effect.forkScoped,
      );

      yield* prune.pipe(
        Effect.delay(pruneEvery),
        Effect.forever,
        Effect.forkScoped,
      );

      return EventStore.of({
        live: Stream.fromPubSub(hub),
        recent: Ref.get(recent).pipe(Effect.map((list) => [...list])),
        days,
        day,
        publish: keep,
        active: Ref.get(active).pipe(Effect.map((map) => [...map.values()])),
      });
    }),
  );
}
