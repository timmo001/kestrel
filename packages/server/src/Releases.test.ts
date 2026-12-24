/**
 * Checks the release notes are kept, and that GitHub failing to answer
 * leaves the last list up.
 */
import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { Releases } from "./Releases.ts";

test("a fresh list isn't asked for again, and a failed refresh answers the last one", async () => {
  let asked = 0;
  let status = 200;

  const github = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        asked++;

        return HttpClientResponse.fromWeb(
          request,
          Response.json(
            [
              {
                tag_name: "1.0.0",
                body: "Summary.",
                published_at: "2026-01-01T00:00:00Z",
                html_url: "https://github.com/timmo001/kestrel",
                draft: false,
                prerelease: false,
              },
            ],
            { status },
          ),
        );
      }),
    ),
  );

  await Effect.gen(function* () {
    const releases = yield* Releases;

    const first = yield* releases.list;

    yield* releases.list;
    expect(asked).toBe(1);

    status = 403;
    yield* TestClock.adjust("7 hours");

    expect(yield* releases.list).toEqual(first);
    expect(asked).toBe(2);
  }).pipe(
    Effect.provide(Releases.layer.pipe(Layer.provide(github))),
    Effect.provide(TestClock.layer()),
    Effect.runPromise,
  );
});
