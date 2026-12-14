/**
 * The parcel look (timmo001/kestrel#40): a second look at each person who
 * comes close, asking SigLIP's image half whether they're carrying
 * something, and the rule that someone who carried something up, left
 * without it and walked away delivered a parcel. A trial on recorded visits
 * found it: a box that went back with its courier, a packet handed over at
 * the door and two takeaways, by day and in infrared. Someone who walks in
 * through the door with a bag stops being seen with it too, so how they
 * left matters as well. SigLIP's text half only ever reads the same few
 * phrases, so their embeddings, and the scale and bias that turn a cosine
 * into a logit, were worked out once by `trial/words.js` and kept in
 * `parcel-words.json`; only the image half runs here.
 *
 * @module
 */
import type { Picture } from "./Frames.ts";
import words from "./parcel-words.json" with { type: "json" };
import type { Box } from "./Protocol.ts";

/** The side of the square SigLIP takes. */
export const size = 224;

/**
 * How much of the picture's height a person's box takes, at least, to be
 * looked at: someone further away is a few pixels across, and reads as
 * carrying anything.
 */
export const closeEnough = 0.4;

/** How long between looks at one person, in ms. */
export const lookEvery = 400;

/** How long nobody's been close, in ms, for a visit to have ended. */
export const visitEnds = 4_000;

/** How far down the picture a box's bottom reaches, at least, to touch its bottom edge. */
const bottomEdge = 0.98;

/**
 * Whether a person's cut off by the bottom of the picture, such as walking
 * out under a camera above the door: shorter there than they've been, so
 * what they carry may be out of the picture, and the look would read as
 * empty-handed.
 */
export const cutOff = ([, top, , bottom]: Box, tallest: number) =>
  bottom >= bottomEdge && bottom - top < tallest * 0.8;

/**
 * Whether someone went out of sight close by, from their last box, such as
 * in through the door, rather than walking away: someone who walks off down
 * the drive gets smaller first. Someone going in under a camera above the
 * door shrinks too, but out of the bottom of the picture, as two people
 * carrying shopping in from the car did.
 */
export const wentInClose = ([, top, , bottom]: Box) =>
  bottom - top >= closeEnough || bottom >= bottomEdge;

/** How sure the third surest look is, at least, that they carried something. */
const carried = 0.7;

/** How sure the last looks are, at most, as they leave without it. */
const leftWithout = 0.4;

/** Looks it takes, at least: some to see it carried, and the last few leaving. */
const fewestLooks = 6;

/** The looks taken as someone leaves. */
const leaving = 4;

/**
 * SigLIP's input for a person: their box with a little room either side,
 * resized to a square, as RGB planes from -1 to 1.
 */
export const toTensor = (picture: Picture, [l, t, r, b]: Box) => {
  const padX = (r - l) * 0.1;
  const padY = (b - t) * 0.05;
  const x1 = Math.max(0, (l - padX) * picture.width);
  const y1 = Math.max(0, (t - padY) * picture.height);
  const x2 = Math.min(picture.width, (r + padX) * picture.width);
  const y2 = Math.min(picture.height, (b + padY) * picture.height);
  const plane = size * size;
  const out = new Float32Array(3 * plane);

  const at = (x: number, y: number, c: number) =>
    picture.rgb[(y * picture.width + x) * 3 + c] ?? 0;

  for (let y = 0; y < size; y++) {
    // Each pixel's middle, read between its four nearest in the box
    const sy = Math.max(0, y1 + ((y + 0.5) * (y2 - y1)) / size - 0.5);
    const y0 = Math.min(picture.height - 1, Math.floor(sy));
    const yb = Math.min(picture.height - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < size; x++) {
      const sx = Math.max(0, x1 + ((x + 0.5) * (x2 - x1)) / size - 0.5);
      const x0 = Math.min(picture.width - 1, Math.floor(sx));
      const xb = Math.min(picture.width - 1, x0 + 1);
      const fx = sx - x0;

      for (let c = 0; c < 3; c++) {
        const top = at(x0, y0, c) * (1 - fx) + at(xb, y0, c) * fx;
        const bottom = at(x0, yb, c) * (1 - fx) + at(xb, yb, c) * fx;
        const value = top * (1 - fy) + bottom * fy;

        out[c * plane + y * size + x] = value / 127.5 - 1;
      }
    }
  }

  return out;
};

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

/** How likely SigLIP thinks each phrase is of a picture, from its embedding. */
const likelihoods = (
  phrases: ReadonlyArray<{ readonly embedding: ReadonlyArray<number> }>,
  picture: Float32Array,
  length: number,
) =>
  phrases.map(({ embedding }) => {
    let dot = 0;

    for (let i = 0; i < picture.length; i++) {
      dot += (picture[i] ?? 0) * (embedding[i] ?? 0);
    }

    return sigmoid(words.scale * (dot / length) + words.bias);
  });

/**
 * How sure SigLIP is that a person is carrying a parcel, from 0 to 1, from
 * its embedding of them: its likeliest phrase that says so against its
 * likeliest that doesn't, as it scores each phrase on its own.
 */
export const parcelScore = (picture: Float32Array) => {
  const length = Math.hypot(...picture) || 1;
  const yes = Math.max(...likelihoods(words.positive, picture, length));
  const no = Math.max(...likelihoods(words.negative, picture, length));

  return yes / (yes + no);
};

const median = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;

  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/**
 * Whether someone delivered a parcel, from each look at them in order, once
 * they've gone: they carried something, their last looks don't, and someone
 * walked away. Someone carrying a bag in through the door stops being seen
 * with it just as a courier who put a parcel down does, but leaves nothing
 * behind. How sure it was they carried it where they did, or none where
 * they didn't.
 */
export const delivered = (
  scores: ReadonlyArray<number>,
  walkedAway: boolean,
) => {
  if (scores.length < fewestLooks || !walkedAway) return undefined;

  const surest = scores.toSorted((a, b) => b - a)[2] ?? 0;

  return surest >= carried && median(scores.slice(-leaving)) < leftWithout
    ? surest
    : undefined;
};
