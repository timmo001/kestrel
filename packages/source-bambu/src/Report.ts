/**
 * What a printer reports about itself over MQTT. P1 and A1 printers send
 * everything once when asked, then only what changed, so each report is
 * merged into the ones before it.
 *
 * @module
 */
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
