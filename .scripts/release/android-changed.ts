/**
 * Decides whether a release needs a new Android APK: whether what goes in the
 * app or its F-Droid listing changed since the last published one, the newest
 * version in the F-Droid index that's older than `RELEASE_TAG`.
 * `android-changed.ts <base> <head>` compares two commits instead.
 */
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { $ } from "bun";

const index = "https://android.timmo.dev/repo/index-v2.json";

/** What the build takes: the package, and these from the web client. */
const paths = [
  "packages/android",
  "packages/web/src/sounds",
  "packages/web/src/kestrel.theme.json",
  "packages/web/src/logo.svg",
];

// Never in the app or its listing, but for package.json, which is read apart
const ignored =
  /\.test\.tsx?$|\/(test|tests|androidTest)\/|^packages\/android\/(oxlint\.config\.ts|tsconfig\.json|package\.json)$/;

interface Dependencies {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalPeers?: string[];
}

interface Lock {
  workspaces: Record<string, Dependencies & { name: string }>;
  packages: Record<string, [string, ...unknown[]]>;
}

interface Index {
  packages: Record<
    string,
    {
      versions: Record<
        string,
        { manifest: { versionName: string; versionCode: number } }
      >;
    }
  >;
}

/** The versioned packages in a bun.lock that the app's dependencies reach. */
function reachable(text: string) {
  const lock = Bun.JSONC.parse(text) as Lock;
  const app = lock.workspaces["packages/android"];
  const found = new Set<string>();
  const seen = new Set<string>();

  const visit = (from: string[], wanted: Dependencies) => {
    // Optional peers, such as Vite, are only the web client's and the docs'
    const peers = Object.keys(wanted.peerDependencies ?? {}).filter(
      (name) => !wanted.optionalPeers?.includes(name),
    );

    for (const name of [
      ...Object.keys({
        ...wanted.dependencies,
        ...wanted.optionalDependencies,
      }),
      ...peers,
    ]) {
      // A package is keyed by its name, or "parent/name" where that parent
      // gets another version, so the closest key wins
      for (let depth = from.length; depth >= 0; depth--) {
        const at = [...from.slice(0, depth), name];
        const key = at.join("/");
        const entry = lock.packages[key];

        if (!entry) continue;

        if (!seen.has(key)) {
          seen.add(key);
          found.add(entry[0]);
          visit(
            at,
            entry.find(
              (part): part is Dependencies => typeof part === "object",
            ) ?? {},
          );
        }

        break;
      }
    }
  };

  visit([app.name], app);

  return found;
}

/** What differs in the app between two commits. */
async function changes(base: string, head: string) {
  const files = (
    await $`git diff --no-renames --name-only ${base} ${head} -- ${paths}`.text()
  )
    .split("\n")
    .filter((file) => file && !ignored.test(file));

  const manifest = async (ref: string) => {
    const { devDependencies: _, ...rest } =
      await $`git show ${ref}:packages/android/package.json`.json();

    return rest;
  };

  if (!Bun.deepEquals(await manifest(base), await manifest(head), true))
    files.push("packages/android/package.json, beyond its devDependencies");

  const before = reachable(await $`git show ${base}:bun.lock`.text());
  const after = reachable(await $`git show ${head}:bun.lock`.text());

  return [
    ...files,
    ...[...after.difference(before)].map((name) => `bun.lock adds ${name}`),
    ...[...before.difference(after)].map((name) => `bun.lock drops ${name}`),
  ];
}

/** Matches the version code in the app's build.gradle.kts. */
function versionCode(version: string) {
  const [major = 0, minor = 0, patch = 0] = version
    .replace(/^v/, "")
    .replace(/-.*/, "")
    .split(".")
    .map(Number);

  return major * 10000 + minor * 100 + patch;
}

/** The tag of the last published APK, older than the release if there is one. */
async function lastPublished(release: string | undefined) {
  const response = await fetch(index, { signal: AbortSignal.timeout(30_000) });

  if (!response.ok)
    throw new Error(`the F-Droid index answered ${response.status}`);

  const published = (await response.json()) as Index;

  const latest = Object.values(published.packages["dev.timmo.kestrel"].versions)
    .map((version) => version.manifest)
    .filter(
      (manifest) => !release || manifest.versionCode < versionCode(release),
    )
    .toSorted((a, b) => b.versionCode - a.versionCode)[0];

  if (!latest) throw new Error("the F-Droid index has no older version");

  const tag =
    await $`git rev-parse --verify --quiet refs/tags/${latest.versionName}`
      .nothrow()
      .quiet();

  if (tag.exitCode !== 0)
    throw new Error(`there's no ${latest.versionName} tag`);

  return latest.versionName;
}

$.cwd(path.join(import.meta.dir, "../.."));

const [from, head = "HEAD"] = Bun.argv.slice(2);

const base =
  from ??
  (await lastPublished(process.env.RELEASE_TAG || undefined).catch(
    (error: Error) => {
      console.log(
        `::warning::Publishing without comparing with the last APK: ${error.message}`,
      );
    },
  ));

const reasons = base
  ? await changes(base, head)
  : ["there's no published APK to compare with"];

const publish = reasons.length > 0;

const summary = [
  publish
    ? `New APK: yes${base ? `, changed since ${base}` : ""}`
    : `New APK: no, the app is the same as in ${base}`,
  ...reasons.map((reason) => `- ${reason}`),
].join("\n");

console.log(summary);

if (process.env.GITHUB_OUTPUT)
  await appendFile(process.env.GITHUB_OUTPUT, `publish=${publish}\n`);

if (process.env.GITHUB_STEP_SUMMARY)
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
