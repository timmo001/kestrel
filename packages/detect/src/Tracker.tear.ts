/**
 * A tear model of the tracker: pictures of a few boxes that move about a
 * small grid, and the camera stopping. Every track starts once, ends once,
 * and only ends after it's started, and what it says has started is what's
 * started and not ended.
 *
 * @module
 */
import {
  assert,
  choice,
  expect,
  g,
  generated,
  host,
  test,
  type Choice,
} from "@anomaly/tear/mbt";
import type { Box, Label } from "./Protocol.ts";
import { tracker, type TrackChange } from "./Tracker.ts";

interface Find {
  readonly label: Label;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

type Act = { op: "update"; finds: Array<Find> } | { op: "clear" };

interface Snap {
  readonly started: Array<number>;
}

interface State {
  /** Ids that started and haven't ended. */
  active: Array<number>;
  /** Ids that have ended. */
  ended: Array<number>;
}

const boxOf = (find: Find): Box => [
  find.x / 10,
  find.y / 10,
  (find.x + find.size) / 10,
  (find.y + find.size) / 10,
];

/** Whether a reply is the tracker's list of changes, which is all it answers. */
const isChanges = (value: unknown): value is Array<TrackChange> =>
  Array.isArray(value);

const tracks = host<ReturnType<typeof tracker>, Act, Array<TrackChange>, Snap>({
  open: () => {
    let id = 0;

    return tracker(() => ++id);
  },
  act: (app, action) =>
    action.op === "clear"
      ? app.clear()
      : app.update(
          action.finds.map((find) => ({
            label: find.label,
            score: 0.9,
            box: boxOf(find),
          })),
        ),
  observe: (app) => ({
    started: app.started().map((change) => change.id),
  }),
});

const find = g.object({
  label: g.element(["person", "vehicle"] as const),
  x: g.int(0, 7),
  y: g.int(0, 3),
  size: g.int(1, 3),
});

export default test<Act, State, { tracks: typeof tracks }>({
  id: "detect-tracker",
  maxSteps: 40,
  hosts: { tracks },
  state: () => ({ active: [], ended: [] }),
  choices: (): Array<Choice<Act>> => [
    generated<Act>(
      "update",
      g.object({
        op: g.constant("update" as const),
        finds: g.array(find, { maxLen: 3 }),
      }),
      8,
    ),
    choice<Act>({ op: "update", finds: [] }, 2),
    choice<Act>({ op: "clear" }),
  ],
  act: (w, action) => {
    w.hosts.tracks.send(action);
  },
  reply: (w, _sent, reply) => {
    assert(isChanges(reply), "reply-shape", "the tracker didn't answer a list");

    for (const change of reply) {
      if (change.active) {
        assert(
          !w.state.active.includes(change.id) &&
            !w.state.ended.includes(change.id),
          "starts-once",
          `track ${change.id} started again`,
        );
        w.state.active.push(change.id);
      } else {
        assert(
          w.state.active.includes(change.id),
          "ends-after-start",
          `track ${change.id} ended without being started`,
        );
        w.state.active = w.state.active.filter((id) => id !== change.id);
        w.state.ended.push(change.id);
      }
    }
  },
  check: (w) => {
    expect(
      w.snapshots.tracks.started.toSorted((a, b) => a - b),
      "started-matches",
    ).toEqual(w.state.active.toSorted((a, b) => a - b));
  },
});
