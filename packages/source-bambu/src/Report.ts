/**
 * What a printer reports about itself over MQTT. P1 and A1 printers send
 * everything once when asked, then only what changed, so each report is
 * merged into the ones before it.
 *
 * @module
 */
import type { Activity, CameraStatus } from "@timmo001/kestrel-core";
import { Option, Predicate, Schema } from "effect";

type Json = Schema.Json;

/** A printer's merged report: its light, and what its print is doing. */
export type Report = Schema.JsonObject;

/** The parts of a printer's messages that are read here. */
const PrinterMessage = Schema.Struct({
  print: Schema.optionalKey(Schema.JsonObject),
  system: Schema.optionalKey(Schema.JsonObject),
});

export const readPrinterMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(PrinterMessage),
);

/** What a printer answers a light command with, where it does. */
const LightAnswer = Schema.Struct({
  command: Schema.Literal("ledctrl"),
  sequence_id: Schema.String,
  result: Schema.String,
});

const readLightAnswer = Schema.decodeUnknownOption(LightAnswer);

/** The id of the light command a printer says it turned down; none for anything else it says. */
export const refusedLight = (system: Schema.JsonObject | undefined) =>
  readLightAnswer(system).pipe(
    Option.filter(({ result }) => result.toLowerCase() !== "success"),
    Option.map((answer) => answer.sequence_id),
  );

const isObject = (value: Json | undefined): value is Schema.JsonObject =>
  Predicate.isObject(value);

const isList = (value: Json | undefined): value is Schema.JsonArray =>
  Array.isArray(value);

/** What tells an item in a list from the others: a tray's id, or which light it is. */
const keyOf = (item: Json) =>
  isObject(item) ? (item["id"] ?? item["node"] ?? null) : null;

const isKeyed = (list: Schema.JsonArray) =>
  list.length > 0 && list.every((item) => keyOf(item) !== null);

/** Whether an item says only which one it is, which means what was there is gone, such as a spool. */
const isEmptied = (item: Json) =>
  isObject(item) &&
  Object.keys(item).every((key) => key === "id" || key === "state");

const mergeValue = (known: Json | undefined, update: Json): Json => {
  if (isObject(known) && isObject(update)) return mergeReport(known, update);

  if (!isList(known) || !isList(update) || !isKeyed(known) || !isKeyed(update))
    return update;

  const merged = new Map(known.map((item) => [keyOf(item), item]));

  for (const item of update) {
    const key = keyOf(item);

    merged.set(key, isEmptied(item) ? item : mergeValue(merged.get(key), item));
  }

  return [...merged.values()];
};

/** Adds what a report says to what's known, keeping what it leaves out. */
export const mergeReport = (known: Report, update: Report): Report =>
  // From entries, so a key such as `__proto__` stays a plain key
  Object.fromEntries([
    ...Object.entries(known),
    ...Object.entries(update).map(([key, value]): [string, Json] => [
      key,
      mergeValue(Object.hasOwn(known, key) ? known[key] : undefined, value),
    ]),
  ]);

/** The lights that light the inside of the printer. Bigger ones have two, switched together. */
const chamberLights = ["chamber_light", "chamber_light2"];

const readLights = Schema.decodeUnknownOption(
  Schema.Struct({
    lights_report: Schema.Array(
      Schema.Struct({ node: Schema.String, mode: Schema.String }),
    ),
  }),
);

const lightsOf = (report: Report) =>
  Option.match(readLights(report), {
    onNone: () => [],
    onSome: (said) =>
      said.lights_report.filter((light) => chamberLights.includes(light.node)),
  });

/** Which of its lights to switch. */
export const lightNames = (report: Report) =>
  lightsOf(report).map((light) => light.node);

/** Whether its light is on, flashing included; none until it's said. */
export const lightOn = (report: Report): Option.Option<boolean> => {
  const lights = lightsOf(report);

  return lights.length === 0
    ? Option.none()
    : Option.some(lights.some((light) => light.mode !== "off"));
};

/** What each of its states means; one that isn't here isn't guessed at. */
const activities = new Map<string, Activity>([
  ["IDLE", "idle"],
  ["SLICING", "preparing"],
  ["PREPARE", "preparing"],
  ["RUNNING", "running"],
  ["PAUSE", "paused"],
  ["FINISH", "finished"],
  ["FAILED", "failed"],
]);

const readState = Schema.decodeUnknownOption(Schema.String);

/** What it's doing, `null` for a state that isn't known; none until it's said. */
const activityOf = (report: Report): Option.Option<Activity | null> =>
  readState(report["gcode_state"]).pipe(
    Option.map((state) => activities.get(state) ?? null),
  );

/** Whether a report says anything about the print, rather than only its lights or temperatures. */
export const saysProgress = (update: Report) =>
  ["gcode_state", "mc_percent", "mc_remaining_time", "layer_num"].some((key) =>
    Object.hasOwn(update, key),
  );

/**
 * When its print finished, in milliseconds. A printer never says, and stays
 * finished until its next print, which can be days, so it's when its state
 * changed. One that had already finished when it was first heard from is
 * `null`, as that could have been any time.
 */
export const finishedAt = (
  known: { readonly report: Report; readonly finishedAt: number | null },
  report: Report,
  now: number,
) => {
  if (!Option.contains(activityOf(report), "finished")) return null;

  const before = activityOf(known.report);

  return Option.isNone(before) || before.value === "finished"
    ? known.finishedAt
    : now;
};

/**
 * The `print_error` a printer gives when someone cancels its print, `0300400C`
 * in Bambu's own list. It says the print failed all the same, and goes back
 * to no error a couple of seconds later.
 */
const cancelledError = 50_348_044;

/**
 * Whether its print was cancelled rather than failed, kept from when it said
 * so until it's doing something else. One cancelled before it was first
 * heard from can't be told from one that failed.
 */
export const cancelled = (
  known: { readonly report: Report; readonly cancelled: boolean },
  update: Report,
) => {
  if (update["print_error"] === cancelledError) return true;

  const state = update["gcode_state"];

  return (
    known.cancelled &&
    (state === undefined ||
      state === "FAILED" ||
      state === known.report["gcode_state"])
  );
};

/** How long a finished print is worth saying, in milliseconds. */
const finishedFor = 60 * 60_000;

const readPercent = Schema.decodeUnknownOption(
  Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
);

const readCount = Schema.decodeUnknownOption(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
);

/** Such as `84 of 130`; none for a print that doesn't say how many it has. */
const layersOf = (report: Report) =>
  Option.all([
    readCount(report["layer_num"]),
    readCount(report["total_layer_num"]),
  ]).pipe(
    Option.filter(([layer, total]) => total > 0 && layer <= total),
    Option.map(([layer, total]) => `${layer} of ${total}`),
  );

/**
 * How its print is going; none until it's said what it's doing. It keeps
 * the last print's numbers until the next one is under way, so they're only
 * read while they're this print's.
 */
export const printStatus = (
  {
    report,
    finishedAt: finished,
    cancelled: stopped,
  }: {
    readonly report: Report;
    readonly finishedAt: number | null;
    readonly cancelled: boolean;
  },
  now: number,
): Option.Option<CameraStatus> =>
  activityOf(report).pipe(
    Option.map((said) => {
      const over =
        (said === "finished" &&
          (finished === null || now - finished >= finishedFor)) ||
        (said === "failed" && stopped);

      const activity = over ? "idle" : said;

      const printing = activity === "running" || activity === "paused";

      const progress =
        printing || activity === "finished"
          ? readPercent(report["mc_percent"])
          : Option.none();

      const minutes = printing
        ? readCount(report["mc_remaining_time"])
        : Option.none();

      return {
        values: [
          { key: "state", name: "State", kind: "state", value: activity },
          {
            key: "progress",
            name: "Progress",
            kind: "percent",
            value: Option.getOrNull(progress),
          },
          {
            key: "time_left",
            name: "Time left",
            kind: "duration",
            value: Option.getOrNull(Option.map(minutes, (left) => left * 60)),
          },
          {
            key: "layer",
            name: "Layer",
            kind: "text",
            value: printing ? Option.getOrNull(layersOf(report)) : null,
          },
        ],
      };
    }),
  );
