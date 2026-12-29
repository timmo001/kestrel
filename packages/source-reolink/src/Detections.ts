/**
 * What a Reolink camera says it sees, read from its `GetAiState` and
 * `GetEvents` replies. A doorbell's press is only in the second.
 *
 * @module
 */
import type { EventKind } from "@timmo001/kestrel-core";
import { Effect, Option, Schema } from "effect";

/** What each of its detections is called as an event. */
const detections = new Map<string, EventKind>([
  ["people", "person"],
  ["vehicle", "vehicle"],
  ["dog_cat", "animal"],
  ["package", "parcel"],
]);

/**
 * The kinds that come once, as they're first seen, and neither start nor
 * end: how long a package stays on says nothing of when it was left, and a
 * doorbell holds a press for a while after it.
 */
export const oneOffs: ReadonlySet<EventKind> = new Set(["parcel", "doorbell"]);

/** A detection's state on older firmware: 1 while it's on. */
const OldState = Schema.Number;

const isOldState = Schema.is(OldState);

/**
 * One detection's state, or `null` for a value of another shape, such as the
 * lists some firmware gives, so it doesn't lose the rest of the reply.
 */
const State = Schema.NullOr(
  Schema.Union([
    OldState,
    Schema.Struct({ alarm_state: Schema.Number, support: Schema.Number }),
  ]),
).pipe(Schema.catchDecoding(() => Effect.succeedSome(null)));

type State = typeof State.Type;

/** A reply's values, each a detection's state where it is one. */
export const States = Schema.Record(Schema.String, State);

export interface States extends Schema.Schema.Type<typeof States> {}

/** Whether a detection is on, or none where the camera doesn't support it or says it in a way Kestrel doesn't know. */
const isOn = (state: State | undefined): Option.Option<boolean> => {
  if (state === undefined || state === null) return Option.none();

  if (isOldState(state)) return Option.some(state === 1);

  return state.support === 1
    ? Option.some(state.alarm_state === 1)
    : Option.none();
};

/** Each kind a `GetAiState` reply has, and whether it's on. */
export const detected = (
  states: States,
): ReadonlyArray<readonly [kind: EventKind, on: boolean]> =>
  Object.entries(states).flatMap(([key, state]) => {
    const kind = detections.get(key);
    const on = isOn(state);

    return kind === undefined || Option.isNone(on) ? [] : [[kind, on.value]];
  });

/** Whether a `GetEvents` reply has the doorbell pressed, or none for a camera without one. */
export const pressed = (states: States): Option.Option<boolean> =>
  isOn(states["visitor"]);
