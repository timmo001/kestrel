/**
 * Reads pictures from ffmpeg's PPM output, one after another on a pipe. Each
 * carries its own size, so a camera whose picture isn't square is scaled to
 * fit without asking its size first.
 *
 * @module
 */

/** A picture as RGB bytes, a row at a time from the top. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

/** `P6`, the width, the height and the largest value, each ended by one whitespace byte. */
const header = /^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/;

/** Splits a pipe of PPM pictures into pictures, keeping what's left of one until the rest arrives. */
export const pictureReader = () => {
  let pending = Buffer.alloc(0);

  return (chunk: Uint8Array): Array<Picture> => {
    pending =
      pending.length === 0
        ? Buffer.from(chunk)
        : Buffer.concat([pending, chunk]);

    const pictures: Array<Picture> = [];

    while (pending.length > 0) {
      // The header is short ASCII, well inside the first 32 bytes
      const found = header.exec(pending.subarray(0, 32).toString("latin1"));

      if (found === null) {
        const startsRight = "P6".startsWith(
          pending.subarray(0, 2).toString("latin1"),
        );

        if (pending.length >= 32 || !startsRight) {
          throw new Error("ffmpeg's output isn't PPM");
        }

        break;
      }

      const width = Number(found[1]);
      const height = Number(found[2]);
      const start = found[0].length;
      const end = start + width * height * 3;

      if (pending.length < end) break;

      pictures.push({
        width,
        height,
        rgb: new Uint8Array(pending.subarray(start, end)),
      });

      pending = pending.subarray(end);
    }

    return pictures;
  };
};
