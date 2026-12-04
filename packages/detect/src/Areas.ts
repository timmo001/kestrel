/**
 * Areas drawn on a picture, as fractions of its width and height: whether a
 * point is inside one, and which cells of a grid over the picture are.
 *
 * @module
 */
import type { Area, Point, Zone } from "./Protocol.ts";

/** Whether a point is inside an area, by counting the edges a ray from it crosses. */
export const inside = ([x, y]: Point, area: Area) => {
  let crossings = 0;

  for (let i = 0, j = area.length - 1; i < area.length; j = i++) {
    const [xi, yi] = area[i] ?? [0, 0];
    const [xj, yj] = area[j] ?? [0, 0];

    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      crossings++;
    }
  }

  return crossings % 2 === 1;
};

/** Whether a point is inside any of the areas. */
export const insideAny = (point: Point, areas: ReadonlyArray<Area>) =>
  areas.some((area) => inside(point, area));

/** The first zone holding a point, by name. */
export const zoneOf = (point: Point, zones: ReadonlyArray<Zone>) =>
  zones.find((zone) => inside(point, zone.area))?.name ?? null;

/** A grid of `width` by `height` cells, with each cell whose middle is in an area set. */
export const covered = (
  width: number,
  height: number,
  areas: ReadonlyArray<Area>,
) => {
  const cells = new Uint8Array(width * height);

  if (areas.length === 0) return cells;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const middle: Point = [(x + 0.5) / width, (y + 0.5) / height];

      cells[y * width + x] = insideAny(middle, areas) ? 1 : 0;
    }
  }

  return cells;
};
