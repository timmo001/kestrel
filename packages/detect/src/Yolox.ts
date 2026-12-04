/**
 * YOLOX-Tiny, the model the stage 2 trial picked (timmo001/kestrel#38): its
 * input, a 416 square of BGR from 0 to 255 with the picture letterboxed in
 * grey, and its output, a row of 85 for each cell of three grids, read back
 * as boxes on the camera's own picture, labelled as Kestrel reports them.
 *
 * @module
 */
import type { Picture } from "./Frames.ts";
import type { Box, Label } from "./Protocol.ts";

/** The side of the square the model takes. */
export const size = 416;

/** Something the model found, on the camera's picture. */
export interface Found {
  readonly label: Label;
  readonly score: number;
  readonly box: Box;
}

/** COCO's classes Kestrel reports, by YOLOX's numbers from 0. */
const labels = new Map<number, Label>([
  [0, "person"],
  [1, "vehicle"],
  [2, "vehicle"],
  [3, "vehicle"],
  [5, "vehicle"],
  [7, "vehicle"],
  [14, "animal"],
  [15, "animal"],
  [16, "animal"],
  [17, "animal"],
  [18, "animal"],
  [19, "animal"],
]);

const minScore = 0.5;

/** The grey YOLOX letterboxes with. */
const padding = 114;

/** Where a picture sits in the square: the gap left and above, and its size. */
export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The model's input for a picture that already fits in the square, as
 * ffmpeg scales it, centred on grey.
 */
export const toTensor = (picture: Picture) => {
  const plane = size * size;
  const out = new Float32Array(3 * plane).fill(padding);
  const left = (size - picture.width) >> 1;
  const top = (size - picture.height) >> 1;

  for (let y = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++) {
      const from = (y * picture.width + x) * 3;
      const to = (y + top) * size + x + left;

      out[to] = picture.rgb[from + 2] ?? 0;
      out[plane + to] = picture.rgb[from + 1] ?? 0;
      out[2 * plane + to] = picture.rgb[from] ?? 0;
    }
  }

  const placement: Placement = {
    left,
    top,
    width: picture.width,
    height: picture.height,
  };

  return { tensor: out, placement };
};

/** How much two boxes overlap, from 0 to 1. */
export const iou = (a: Box, b: Box) => {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  const overlap = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const area = (box: Box) => (box[2] - box[0]) * (box[3] - box[1]);

  return overlap / (area(a) + area(b) - overlap);
};

/** Keeps the surest of boxes of one label that overlap. */
const suppress = (found: ReadonlyArray<Found>) => {
  const kept: Array<Found> = [];

  for (const each of found.toSorted((a, b) => b.score - a.score)) {
    if (
      !kept.some(
        (other) =>
          other.label === each.label && iou(other.box, each.box) > 0.45,
      )
    ) {
      kept.push(each);
    }
  }

  return kept;
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** What the model found, as boxes in fractions of the camera's picture. */
export const decode = (output: Float32Array, placement: Placement) => {
  const found: Array<Found> = [];
  let row = 0;

  for (const stride of [8, 16, 32]) {
    const cells = size / stride;

    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++, row++) {
        const at = row * 85;
        const objectness = output[at + 4] ?? 0;

        if (objectness < minScore) continue;

        let best = 0;
        let bestClass = -1;

        for (let c = 0; c < 80; c++) {
          const score = output[at + 5 + c] ?? 0;

          if (score > best) [best, bestClass] = [score, c];
        }

        const label = labels.get(bestClass);
        const score = objectness * best;

        if (label === undefined || score < minScore) continue;

        const cx = ((output[at] ?? 0) + x) * stride;
        const cy = ((output[at + 1] ?? 0) + y) * stride;
        const w = Math.exp(output[at + 2] ?? 0) * stride;
        const h = Math.exp(output[at + 3] ?? 0) * stride;

        const fx = (value: number) =>
          clamp((value - placement.left) / placement.width);

        const fy = (value: number) =>
          clamp((value - placement.top) / placement.height);

        found.push({
          label,
          score,
          box: [fx(cx - w / 2), fy(cy - h / 2), fx(cx + w / 2), fy(cy + h / 2)],
        });
      }
    }
  }

  return suppress(found);
};
