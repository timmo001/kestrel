/**
 * What `kestrel watch` makes of the events it follows: which ones it was
 * asked for, and whether each camera has something detected, worked out from
 * what is active now rather than from any one event. A track starts in each
 * zone it walks into and ends in each of them, so a zone stays detected
 * until its own end.
 *
 * @module
 */
import type { CameraEvent, CameraId, EventKind } from "@timmo001/kestrel-core";

/** What to follow; an empty list means any. */
export interface Filter {
  readonly cameras: ReadonlyArray<CameraId>;
  readonly kinds: ReadonlyArray<EventKind>;
  readonly zones: ReadonlyArray<string>;
}

export type CameraState = "detected" | "clear";

/** A line `watch` prints: an event as it arrived, or a camera's state changing. */
export type Change =
  | { readonly type: "event"; readonly event: CameraEvent }
  | {
      readonly type: "state";
      readonly camera: CameraId;
      readonly state: CameraState;
      /** The event that changed it. */
      readonly event: CameraEvent;
    };

/** Whether an event is on a camera, of a kind and in a zone that `filter` asks for. */
export const matches = (filter: Filter, event: CameraEvent) =>
  event.camera !== null &&
  (filter.cameras.length === 0 || filter.cameras.includes(event.camera)) &&
  (filter.kinds.length === 0 || filter.kinds.includes(event.kind)) &&
  (filter.zones.length === 0 ||
    (event.zone !== undefined && filter.zones.includes(event.zone)));

/**
 * Follows events one at a time. A camera is `detected` while anything that
 * matches the filter is active on it. What's active is kept by the
 * detector's track number and zone, or by kind for what a source reports
 * without one.
 */
export const watcher = (filter: Filter) => {
  const active = new Map<string, CameraEvent>();
  const states = new Map<CameraId, CameraState>();

  const settle = (camera: CameraId, event: CameraEvent): Array<Change> => {
    const state: CameraState = [...active.values()].some(
      (each) => each.camera === camera && matches(filter, each),
    )
      ? "detected"
      : "clear";

    const before = states.get(camera) ?? "clear";

    states.set(camera, state);

    return state === before ? [] : [{ type: "state", camera, state, event }];
  };

  const keyOf = (camera: CameraId, event: CameraEvent) =>
    `${camera}#${event.track ?? event.kind}#${event.zone ?? ""}`;

  return {
    /** What one event changes. */
    event: (event: CameraEvent): Array<Change> => {
      const { camera } = event;

      if (camera === null) return [];

      const changes: Array<Change> = matches(filter, event)
        ? [{ type: "event", event }]
        : [];

      if (event.active === null) return changes;

      if (event.active) active.set(keyOf(camera, event), event);
      else active.delete(keyOf(camera, event));

      return [...changes, ...settle(camera, event)];
    },
    /**
     * Starts again from what's active now, such as on connecting or after
     * the connection dropped, giving the cameras whose state that changes.
     */
    replace: (now: ReadonlyArray<CameraEvent>): Array<Change> => {
      const latest = new Map<CameraId, CameraEvent>();

      for (const each of active.values()) {
        if (each.camera !== null) latest.set(each.camera, each);
      }

      active.clear();

      for (const each of now) {
        if (each.camera === null || each.active !== true) continue;

        active.set(keyOf(each.camera, each), each);
        latest.set(each.camera, each);
      }

      return [...new Set([...latest.keys(), ...states.keys()])].flatMap(
        (camera) => {
          const event = latest.get(camera);

          return event === undefined ? [] : settle(camera, event);
        },
      );
    },
  };
};
