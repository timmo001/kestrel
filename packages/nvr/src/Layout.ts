/**
 * How the recordings folder is laid out: a folder per camera, by its key,
 * marked so clearing out only ever touches those, holding a folder per day
 * of files named by the local time each starts, with its UTC offset and any
 * tags after it, such as `front-door/1/2026-11-12/14-02-33+0000.motion.mp4`.
 *
 * @module
 */
import { Data } from "effect";

/** The file each camera's folder holds, so clearing out only ever touches those. */
export const marker = ".kestrel-recordings";

/** The file each day folder keeps what's been read of its files in, so a restart doesn't read them all again. */
export const lengthsFile = ".kestrel-lengths.json";

export const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A file's start time, the UTC offset it was recorded at when it has one,
 * and any tags, such as `14-02-33+0100.mp4` or `14-02-33.motion+pir.mp4`.
 * Kestrel's own recordings carry the offset, so the hour that repeats when
 * the clocks go back gets names of its own; copies from a recorder, which
 * keeps no zone, don't.
 */
export const filePattern =
  /^(\d{2})-(\d{2})-(\d{2})([+-]\d{4})?(?:\.([a-z0-9-]+(?:\+[a-z0-9-]+)*))?\.mp4$/;

/** What a file's name says: its local start time, such as `14:02:33`, when exactly that was if it says, and its tags. */
export interface Named {
  readonly time: string;
  /** Its UTC offset in minutes, such as 60 for `+0100`, when its name has one. */
  readonly offset: number | undefined;
  readonly tags: ReadonlyArray<string>;
}

/** What a file's name says, or none when it isn't a recording's. */
export const parseName = (name: string): Named | undefined => {
  const match = filePattern.exec(name);

  if (match === null) return undefined;

  const offset = match[4];

  return {
    time: `${match[1]}:${match[2]}:${match[3]}`,
    offset:
      offset === undefined
        ? undefined
        : (offset.startsWith("-") ? -1 : 1) *
          (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5))),
    tags: match[5]?.split("+") ?? [],
  };
};

/**
 * When a file on a day, such as `2026-11-12`, starts, in milliseconds since
 * 1970: exactly by its offset, or as this machine's local time without one.
 */
export const startOf = (date: string, named: Named) => {
  const [year = 1970, month = 1, day = 1] = date.split("-").map(Number);

  const [hours = 0, minutes = 0, seconds = 0] = named.time
    .split(":")
    .map(Number);

  return named.offset === undefined
    ? new Date(year, month - 1, day, hours, minutes, seconds).getTime()
    : Date.UTC(year, month - 1, day, hours, minutes, seconds) -
        named.offset * 60_000;
};

const keyPattern = /^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/;

const tagPattern = /^[a-z0-9-]+$/;

/**
 * Whether a file with these tags is footage recorded all the time rather
 * than a clip: one with no tags, or tagged `normal`, as a recorder marks its
 * continuous files even when something else happened in them.
 */
export const isContinuous = (tags: ReadonlyArray<string>) =>
  tags.length === 0 || tags.includes("normal");

/** A key that isn't lower-case words joined by slashes, which could reach outside the folder. */
export class InvalidKey extends Data.TaggedError("InvalidKey")<{
  readonly key: string;
}> {}

/** Whether a key is safe to make a folder from. */
export const isKey = (key: string) => keyPattern.test(key);

/** The local day of a time, such as `2026-11-12`. */
export const localDate = (millis: number) => {
  const date = new Date(millis);

  return [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
};

/** The local time of a time, such as `2026-11-12T14:02:33`. */
export const localTime = (millis: number) => {
  const date = new Date(millis);

  const clock = [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");

  return `${localDate(millis)}T${clock}`;
};

/** A file's name from its start time, such as `14:02:33`, and tags, which must be lower-case words. */
export const fileName = (time: string, tags: ReadonlyArray<string>) => {
  const kept = tags.filter((tag) => tagPattern.test(tag));
  const start = time.replaceAll(":", "-");

  return kept.length === 0 ? `${start}.mp4` : `${start}.${kept.join("+")}.mp4`;
};
