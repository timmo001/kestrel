/**
 * Kestrel's release notes, from its public releases on GitHub, for the
 * What's new page. GitHub is asked only when a page asks, and the answer is
 * kept in memory for a few hours.
 */
import {
  compareVersions,
  isStableVersion,
} from "@timmo001/groundwork-tokens/changelog";
import { version } from "@timmo001/kestrel-core";
import { Cache, Context, Effect, Exit, Layer, Ref, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ReleasesUnavailable, type Release, type ReleaseList } from "./Api.ts";

const repository = "timmo001/kestrel";

/** How many releases are listed. */
const listed = 10;

const GithubReleases = Schema.Array(
  Schema.Struct({
    tag_name: Schema.String,
    body: Schema.NullOr(Schema.String),
    published_at: Schema.NullOr(Schema.String),
    html_url: Schema.String,
    draft: Schema.Boolean,
    prerelease: Schema.Boolean,
  }),
);

// Read here rather than with Groundwork's `githubReleases`, whose notes leave
// out each release's summary and highlights
const fetchReleases = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;

  const response = yield* HttpClientRequest.get(
    `https://api.github.com/repos/${repository}/releases`,
    {
      // More than are listed, since prereleases are left out
      urlParams: { per_page: "30" },
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": `kestrel/${version}`,
        "x-github-api-version": "2022-11-28",
      },
    },
  ).pipe(http.execute, Effect.flatMap(HttpClientResponse.filterStatusOk));

  const releases =
    yield* HttpClientResponse.schemaBodyJson(GithubReleases)(response);

  return releases
    .flatMap((release): ReadonlyArray<Release> =>
      release.draft ||
      release.prerelease ||
      release.published_at === null ||
      !isStableVersion(release.tag_name)
        ? []
        : [
            {
              version: release.tag_name,
              date: release.published_at,
              url: release.html_url,
              notes: release.body ?? "",
            },
          ],
    )
    .toSorted((a, b) => compareVersions(b.version, a.version))
    .slice(0, listed);
});

export class Releases extends Context.Service<
  Releases,
  {
    /** The newest releases: the last list GitHub gave when it won't give one now. */
    readonly list: Effect.Effect<ReleaseList, ReleasesUnavailable>;
  }
>()("@timmo001/kestrel-server/Releases") {
  static readonly layer = Layer.effect(
    Releases,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;

      const last = yield* Ref.make<ReadonlyArray<Release> | undefined>(
        undefined,
      );

      // Several asking at once share one request, and a failure isn't kept,
      // so the next to ask tries again
      const cache = yield* Cache.makeWith(
        () =>
          fetchReleases.pipe(
            Effect.timeout("10 seconds"),
            Effect.tap((releases) => Ref.set(last, releases)),
            Effect.provideService(HttpClient.HttpClient, http),
          ),
        {
          capacity: 1,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? "6 hours" : 0),
        },
      );

      const list = Cache.get(cache, "releases").pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* Effect.logWarning(
              "Couldn't read the releases from GitHub",
              error,
            );

            const kept = yield* Ref.get(last);

            if (kept !== undefined) return kept;

            return yield* new ReleasesUnavailable({
              message: "GitHub couldn't be reached for the release notes",
            });
          }),
        ),
        Effect.map((releases) => ({
          version,
          releases,
          more: `https://github.com/${repository}/releases`,
        })),
      );

      return Releases.of({ list });
    }),
  );
}
