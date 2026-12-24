/**
 * Search by description (timmo001/kestrel#42): the words asked, embedded by
 * SigLIP's text half, against the embedding of each find `SearchStore` keeps.
 * The text half is a process of its own (the detector's `--mode text`),
 * started by a search and stopped once none has come for a minute. What
 * people type is never logged or kept.
 *
 * @module
 */
import type * as Protocol from "@timmo001/kestrel-detect/protocol";
import type { FoundMatch } from "@timmo001/kestrel-core";
import {
  Context,
  Deferred,
  Effect,
  Fiber,
  FiberHandle,
  Layer,
  Option,
  Queue,
  RcRef,
  Schema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  BadSearch,
  SearchDownloading,
  SearchNoMemory,
  SearchOff,
  SearchUnavailable,
} from "./Api.ts";
import { detectorProgram } from "./Detector.ts";
import { searchFiles, supported } from "./Models.ts";
import { floatsOf, SearchStore, type KeptFind } from "./SearchStore.ts";
import { Sources } from "./Sources.ts";
import { Usage } from "./Usage.ts";

/** How long the text half is kept after the last search. */
const idle = "60 seconds";

/** The free memory it takes to start the text half, in bytes. */
const needs = 1.5 * 1024 ** 3;

/** The longest description it takes, in characters. */
const longest = 200;

/** How many finds a search answers with. */
const most = 12;

/** What the text half writes. */
const Said = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready") }),
  Schema.Struct({
    type: Schema.Literal("embedded"),
    id: Schema.Number,
    embedding: Schema.NullOr(Schema.String),
    message: Schema.NullOr(Schema.String),
  }),
]);

const decodeSaid = Schema.decodeUnknownOption(Schema.fromJsonString(Said));

/** The closest finds to the words' embedding, closest first. */
const closest = (
  finds: ReadonlyArray<KeptFind>,
  words: Float32Array,
): Array<FoundMatch> => {
  const length = Math.hypot(...words) || 1;

  return finds
    .map(({ id, camera, kind, zone, time, embedding }) => {
      let dot = 0;

      for (let index = 0; index < embedding.length; index++) {
        dot += (embedding[index] ?? 0) * (words[index] ?? 0);
      }

      return { id, camera, kind, zone, time, score: dot / length };
    })
    .toSorted((a, b) => b.score - a.score)
    .slice(0, most);
};

const couldNotRun = () =>
  new SearchUnavailable({
    message:
      "Search by description couldn't run on this computer. The server's log says why.",
  });

export class Search extends Context.Service<
  Search,
  {
    /** The finds closest to a description, closest first. */
    readonly find: (
      words: string,
    ) => Effect.Effect<
      Array<FoundMatch>,
      | BadSearch
      | SearchOff
      | SearchDownloading
      | SearchNoMemory
      | SearchUnavailable
    >;
  }
>()("@timmo001/kestrel-server/Search") {
  static readonly layer = Layer.effect(
    Search,
    Effect.gen(function* () {
      const sources = yield* Sources;
      const store = yield* SearchStore;
      const usage = yield* Usage;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { node, script } = yield* detectorProgram;
      const scope = yield* Effect.scope;

      /** The text half's files, once they've been checked this run. */
      let files: Effect.Success<ReturnType<typeof searchFiles>> | null = null;
      /** Why they couldn't be had, last time. */
      let failure: string | null = null;

      const getting = yield* FiberHandle.make();

      const services =
        yield* Effect.context<
          Effect.Services<ReturnType<typeof searchFiles>>
        >();

      /** Gets the files, unless that's already going. */
      const fetch = FiberHandle.run(
        getting,
        Effect.suspend(() => {
          failure = null;

          return searchFiles();
        }).pipe(
          Effect.tap((found) =>
            Effect.sync(() => {
              files = found;
            }),
          ),
          Effect.catch((error) => {
            failure = error.message;

            return Effect.logWarning(`Search: ${error.message}`);
          }),
          Effect.provideContext(services),
        ),
        { onlyIfMissing: true },
      ).pipe(Effect.asVoid);

      // Had as soon as search is on, so the first search doesn't wait for them
      if (supported) {
        yield* sources.search.pipe(
          Stream.changes,
          Stream.runForEach((on) =>
            !on
              ? FiberHandle.clear(getting)
              : files === null
                ? fetch
                : Effect.void,
          ),
          Effect.forkScoped,
        );
      }

      let lastId = 0;

      /** Starts the text half, which lasts as long as its scope. */
      const start = Effect.gen(function* () {
        const { now } = yield* usage.report;

        if (files === null) return yield* couldNotRun();

        if (now.memoryFree < needs) {
          return yield* new SearchNoMemory({
            message:
              "There isn't enough free memory to search just now. It needs about 1.5 GB.",
          });
        }

        const asks = yield* Queue.unbounded<string>();

        const handle = yield* spawner
          .spawn(
            ChildProcess.make(
              node,
              [
                script,
                "--mode",
                "text",
                "--runtime",
                files.runtime,
                "--model",
                files.model,
                "--tokenizer",
                files.tokenizer,
              ],
              {
                detached: false,
                forceKillAfter: "5 seconds",
                stdin: {
                  stream: Stream.fromQueue(asks).pipe(Stream.encodeText),
                },
                stdout: "pipe",
                stderr: "pipe",
              },
            ),
          )
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning(`Search: ${error.message}`).pipe(
                Effect.andThen(Effect.fail(couldNotRun())),
              ),
            ),
          );

        const ready = yield* Deferred.make<void, SearchUnavailable>();

        const asked = new Map<
          number,
          Deferred.Deferred<Float32Array, SearchUnavailable>
        >();

        let gone = false;

        /** It ended by itself, so what waits on it is told, and it isn't used again. */
        const lost = Effect.gen(function* () {
          gone = true;

          yield* Effect.logWarning("Search: the text half stopped");
          yield* Deferred.fail(ready, couldNotRun());
          yield* Effect.forEach(
            asked.values(),
            (answer) => Deferred.fail(answer, couldNotRun()),
            { discard: true },
          );
          yield* RcRef.invalidate(worker).pipe(Effect.forkIn(scope));
        });

        yield* handle.stderr.pipe(
          Stream.decodeText,
          Stream.splitLines,
          Stream.filter((line) => line.trim() !== ""),
          Stream.runForEach((line) => Effect.logWarning(`Search: ${line}`)),
          Effect.ignore,
          Effect.forkScoped,
        );

        yield* handle.stdout.pipe(
          Stream.decodeText,
          Stream.splitLines,
          Stream.runForEach((line) =>
            Effect.gen(function* () {
              const said = Option.getOrUndefined(decodeSaid(line));

              if (said === undefined) return;

              if (said.type === "ready") {
                yield* Deferred.succeed(ready, undefined);

                return;
              }

              const answer = asked.get(said.id);

              if (answer === undefined) return;

              if (said.embedding === null) {
                yield* Effect.logWarning(
                  `Search: ${said.message ?? "the text model gave nothing"}`,
                );
                yield* Deferred.fail(answer, couldNotRun());
              } else {
                yield* Deferred.succeed(answer, floatsOf(said.embedding));
              }
            }),
          ),
          Effect.ignore,
          Effect.andThen(lost),
          Effect.forkScoped,
        );

        yield* Deferred.await(ready).pipe(
          Effect.timeoutOrElse({
            duration: "2 minutes",
            orElse: () => Effect.fail(couldNotRun()),
          }),
        );

        return (words: string) =>
          Effect.suspend(() => {
            if (gone) return Effect.fail(couldNotRun());

            const id = ++lastId;

            const request: Protocol.WordsRequest = {
              type: "words",
              id,
              words,
            };

            return Effect.gen(function* () {
              const answer = yield* Deferred.make<
                Float32Array,
                SearchUnavailable
              >();

              asked.set(id, answer);
              yield* Queue.offer(asks, `${JSON.stringify(request)}\n`);

              return yield* Deferred.await(answer);
            }).pipe(
              Effect.timeoutOrElse({
                duration: "1 minute",
                orElse: () => Effect.fail(couldNotRun()),
              }),
              Effect.ensuring(Effect.sync(() => asked.delete(id))),
            );
          });
      });

      // Shared by the searches there are, one start at a time, and kept a
      // while after the last
      const worker: RcRef.RcRef<
        (words: string) => Effect.Effect<Float32Array, SearchUnavailable>,
        SearchNoMemory | SearchUnavailable
      > = yield* RcRef.make({ acquire: start, idleTimeToLive: idle });

      /**
       * On a fiber of the server's own, so a client that goes away stops
       * waiting, not the model.
       */
      const embed = (words: string) =>
        RcRef.get(worker).pipe(
          Effect.flatMap((ask) => ask(words)),
          Effect.scoped,
          Effect.forkIn(scope),
          Effect.flatMap(Fiber.join),
        );

      const find = Effect.fn("Search.find")(function* (asked: string) {
        const words = asked.trim();

        if (words === "" || words.length > longest) {
          return yield* new BadSearch({
            message: `Describe what you're looking for in up to ${longest} characters.`,
          });
        }

        const on = yield* sources.search.pipe(
          Stream.runHead,
          Effect.map(Option.getOrElse(() => false)),
        );

        if (!on) {
          return yield* new SearchOff({
            message: "Search by description is turned off.",
          });
        }

        if (!supported) {
          return yield* new SearchUnavailable({
            message:
              "Search by description doesn't run on this kind of computer yet.",
          });
        }

        if (files === null) {
          const why = failure;

          yield* fetch;

          return yield* why === null
            ? new SearchDownloading({
                message:
                  "The search model is still downloading. Try again in a few minutes.",
              })
            : new SearchUnavailable({
                message:
                  "Couldn't download the search model. It's being tried again, and the server's log says what went wrong.",
              });
        }

        const finds = yield* store.finds;

        // Nothing to compare with, so the model isn't started
        if (finds.length === 0) return [];

        return closest(finds, yield* embed(words));
      });

      return Search.of({ find });
    }),
  );
}
