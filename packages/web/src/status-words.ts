/**
 * What a camera's status says in its label on Live: the words in full, for a
 * small picture and for a screen reader, and how far its bar is.
 */
import type { Activity, CameraStatus } from "@timmo001/kestrel-core";

/** What the label shows for a camera that's busy. */
export interface StatusWords {
  readonly activity: Exclude<Activity, "idle">;
  /** Such as `64% · 42 min left`. */
  readonly full: string;
  /** The same for a small picture, such as `64% · 42m`. */
  readonly short: string;
  /** The rest of what it says, for a camera alone on a wide screen, such as `Layer 84 of 130`. */
  readonly more: string;
  /** All of it, read aloud. */
  readonly spoken: string;
  /** How far along it is, from 0 to 100; `null` for no bar. */
  readonly percent: number | null;
}

const activityNames: Record<StatusWords["activity"], string> = {
  preparing: "Preparing",
  running: "Running",
  paused: "Paused",
  finished: "Finished",
  failed: "Failed",
};

/** A length of time with each unit's name, leaving out the hours or minutes there are none of. */
const lengthWith = (
  seconds: number,
  name: (count: number, unit: "hour" | "minute") => string,
) => {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);

  return [
    hours > 0 ? name(hours, "hour") : "",
    minutes % 60 > 0 ? name(minutes % 60, "minute") : "",
  ]
    .filter((part) => part !== "")
    .join(" ");
};

const spokenUnit = (count: number, unit: string) =>
  `${count} ${unit}${count === 1 ? "" : "s"}`;

/** How long is left, in full, short and spoken; under a minute has no number. */
const timeLeft = (seconds: number) =>
  seconds < 30
    ? {
        full: "under 1 min left",
        short: "<1m",
        spoken: "under a minute left",
      }
    : {
        full: `${lengthWith(seconds, (count, unit) => `${count} ${unit === "hour" ? "h" : "min"}`)} left`,
        short: lengthWith(
          seconds,
          (count, unit) => `${count}${unit.slice(0, 1)}`,
        ),
        spoken: `${lengthWith(seconds, spokenUnit)} left`,
      };

/**
 * What to say for a camera's status, or nothing for one that's idle or doing
 * something this page doesn't know. Only one that's running says how long is
 * left, and only one that's running or paused how far along it is.
 */
export const statusWords = ({
  values,
}: CameraStatus): StatusWords | undefined => {
  const activity = values.find((value) => value.kind === "state")?.value;

  if (activity === undefined || activity === null || activity === "idle") {
    return undefined;
  }

  const running = activity === "running";
  const underWay = running || activity === "paused";

  const percent = underWay
    ? (values.find((value) => value.kind === "percent")?.value ?? null)
    : null;

  const seconds = running
    ? (values.find((value) => value.kind === "duration")?.value ?? null)
    : null;

  const left = seconds === null ? undefined : timeLeft(seconds);

  // Whole, and never 100% before it's done
  const progress = percent === null ? undefined : `${Math.floor(percent)}%`;

  // Running goes without saying beside how far along it is
  const state =
    running && (progress !== undefined || left !== undefined)
      ? undefined
      : activityNames[activity];

  const more = underWay
    ? values
        .flatMap((value) =>
          value.kind === "text" && value.value !== null
            ? `${value.name} ${value.value}`
            : [],
        )
        .join(" · ")
    : "";

  const joined = (
    parts: ReadonlyArray<string | undefined>,
    separator: string,
  ) =>
    parts.filter((part) => part !== undefined && part !== "").join(separator);

  return {
    activity,
    full: joined([state, progress, left?.full], " · "),
    short: joined([state, progress, left?.short], " · "),
    more,
    spoken: joined(
      [activityNames[activity], progress, left?.spoken, more],
      ", ",
    ),
    percent,
  };
};
