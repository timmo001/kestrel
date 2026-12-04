/**
 * Kestrel's own motion: each picture, shrunk to a grid of grey cells, against
 * a background that slowly takes in what stays still. Cells under a mask
 * don't count. When most of the picture changes at once, such as the lights
 * or a camera's night mode coming on, it starts the background again rather
 * than calling it motion.
 *
 * @module
 */
import { covered } from "./Areas.ts";
import type { Picture } from "./Frames.ts";
import type { Area } from "./Protocol.ts";

/** Pixels to a cell, each way. */
const cellSize = 4;

/** How far a cell's grey, from 0 to 255, moves from the background to count as changed. */
const changedBy = 25;

/** How much of each picture the background takes in. */
const learning = 0.05;

/** Changed cells it takes, at least, and as a share of those watched. */
const fewestCells = 6;
const smallestShare = 0.004;

/** A share of changed cells past this is the whole picture changing, not motion. */
const largestShare = 0.6;

/** Watches one camera's pictures for motion outside its masks. */
export const motionWatcher = (masks: ReadonlyArray<Area>) => {
  let width = 0;
  let height = 0;
  let masked = new Uint8Array(0);
  let watched = 0;
  let background: Float32Array | null = null;

  const greys = (picture: Picture) => {
    const cells = new Float32Array(width * height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // One pixel from the middle of each cell is enough to see something move
        const px = x * cellSize + (cellSize >> 1);
        const py = y * cellSize + (cellSize >> 1);
        const at = (py * picture.width + px) * 3;

        cells[y * width + x] =
          0.299 * (picture.rgb[at] ?? 0) +
          0.587 * (picture.rgb[at + 1] ?? 0) +
          0.114 * (picture.rgb[at + 2] ?? 0);
      }
    }

    return cells;
  };

  /** Whether this picture shows motion. */
  return (picture: Picture) => {
    const w = Math.floor(picture.width / cellSize);
    const h = Math.floor(picture.height / cellSize);

    if (w !== width || h !== height) {
      width = w;
      height = h;
      masked = covered(width, height, masks);
      watched = masked.reduce((sum, cell) => sum + (cell === 0 ? 1 : 0), 0);
      background = null;
    }

    const now = greys(picture);

    if (background === null) {
      background = now;

      return false;
    }

    let changed = 0;

    for (let i = 0; i < now.length; i++) {
      const was = background[i] ?? 0;
      const is = now[i] ?? 0;

      if (masked[i] === 0 && Math.abs(is - was) > changedBy) changed++;

      background[i] = was + (is - was) * learning;
    }

    if (changed > watched * largestShare) {
      background = now;

      return false;
    }

    return changed >= Math.max(fewestCells, watched * smallestShare);
  };
};
