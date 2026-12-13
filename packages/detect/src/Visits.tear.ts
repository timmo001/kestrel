/**
 * A tear model of the parcel look's visits: a person walking about close
 * to the camera, a parcel look that takes a while to answer, and the
 * camera stopping looking meanwhile, as it does when its stream drops.
 * It only follows people whose tracks are still going, and a visit the
 * camera ended isn't brought back by a look that answers after.
 *
 * @module
 */
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import type { Box } from "./Protocol.ts";
import { tracker, type TrackChange } from "./Tracker.ts";
import { visitWatcher, type Delivered } from "./Visits.ts";
import { zoneFollower } from "./Zones.ts";

type Act =
  | { op: "frame"; x: number | null }
  | { op: "answer"; score: number }
  | { op: "clear" }
  | { op: "wait"; ms: number };

interface Snap {
  readonly started: Array<number>;
  readonly people: Array<number>;
  readonly visit: Array<number> | null;
  readonly looking: boolean;
}

interface State {
  /** Whether the camera stopped looking since the last picture. */
  cleared: boolean;
}

/** Pictures come 5 a second. */
const pictureEvery = 200;

interface Camera {
  readonly tracks: ReturnType<typeof tracker>;
  readonly visits: ReturnType<typeof visitWatcher>;
  now: number;
  /** The looks waiting on their answer, oldest first. */
  readonly waiting: Array<(score: number | undefined) => void>;
  /** The look in progress, as the detector does one at a time. */
  looking: Promise<void> | null;
  readonly parcels: Array<Delivered>;
}

const open = () => {
  let lastId = 0;

  const tracks = tracker(() => ++lastId);
  const zones = zoneFollower([]);
  const visits = visitWatcher({ tracks, zones, stopped: () => false });

  const app: Camera = {
    tracks,
    visits,
    now: 1_000_000,
    waiting: [],
    looking: null,
    parcels: [],
  };

  const report = (change: TrackChange) => {
    if (change.active) {
      zones.start(change.id, [0, 0]);

      return;
    }

    zones.end(change.id);
    visits.ended(change);
  };

  const keep = (parcel: Delivered | undefined) => {
    if (parcel !== undefined) app.parcels.push(parcel);
  };

  return {
    app,
    frame: (box: Box | null) => {
      app.now += pictureEvery;

      const found =
        box === null ? [] : [{ label: "person" as const, score: 0.9, box }];

      for (const change of tracks.update(found)) report(change);

      app.looking = visits
        .look(
          app.now,
          () =>
            new Promise((resolve) => {
              app.waiting.push(resolve);
            }),
        )
        .then((parcel) => {
          keep(parcel);
          app.looking = null;
        });
    },
    clear: () => {
      for (const change of tracks.clear()) report(change);

      keep(visits.end());
    },
  };
};

type App = ReturnType<typeof open>;

/** Lets every look that was answered carry on as far as it can. */
const settle = async () => {
  for (let turn = 0; turn < 5; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const visits = host<App, Act, null, Snap>({
  open,
  act: async (camera, action) => {
    switch (action.op) {
      case "frame":
        camera.frame(
          action.x === null
            ? null
            : [action.x / 10, 0.3, action.x / 10 + 0.2, 0.9],
        );
        break;
      case "answer":
        camera.app.waiting.shift()?.(action.score);
        break;
      case "clear":
        camera.clear();
        break;
      case "wait":
        camera.app.now += action.ms;
        break;
    }

    await settle();

    return null;
  },
  observe: (camera) => ({
    started: camera.app.tracks.started().map((track) => track.id),
    ...camera.app.visits.following(),
    looking: camera.app.looking !== null,
  }),
  close: async (camera) => {
    for (const answer of camera.app.waiting) answer(undefined);

    await settle();
  },
});

export default test<Act, State, { visits: typeof visits }>({
  id: "detect-visits",
  maxSteps: 30,
  hosts: { visits },
  state: () => ({ cleared: false }),
  choices: (w): Array<Choice<Act>> =>
    w.snapshots.visits.looking
      ? [
          choice<Act>({ op: "answer", score: 0.9 }, 3),
          choice<Act>({ op: "answer", score: 0.1 }, 3),
          choice<Act>({ op: "clear" }),
          choice<Act>({ op: "wait", ms: 1_000 }),
        ]
      : [
          ...[0, 1, 2, 3, 4].map((x) => choice<Act>({ op: "frame", x }, 2)),
          choice<Act>({ op: "frame", x: null }),
          choice<Act>({ op: "clear" }),
          choice<Act>({ op: "wait", ms: 5_000 }),
        ],
  act: (w, action) => {
    if (action.op === "frame" || action.op === "clear") {
      w.state.cleared = action.op === "clear";
    }

    w.hosts.visits.send(action);
  },
  check: (w) => {
    const { started, people, visit } = w.snapshots.visits;

    assert(
      people.every((id) => started.includes(id)),
      "follows-only-tracked",
      `follows ${JSON.stringify(people)} with only ${JSON.stringify(started)} going`,
    );

    assert(
      !w.state.cleared || visit === null,
      "cleared-stays-ended",
      `a visit of ${JSON.stringify(visit)} came back after the camera stopped looking`,
    );
  },
});
