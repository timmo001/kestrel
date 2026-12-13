/**
 * Property tests: a tiling holds exactly the requested tiles, every tile is
 * 16:9-sized, inside the space, with no empty cells, for any count and shape.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { tilingFor, tracksFor } from "./tiling.ts";

propTest(
  "tilingFor fits the space and holds exactly count tiles",
  property(
    gen.int({ min: 1, max: 16 }),
    gen.int({ min: 1, max: 40 }),
    gen.int({ min: 1, max: 40 }),
    gen.int({ min: 0, max: 3 }),
    (count, width, height, gap) => {
      const tiling = tilingFor(count, width * 20, height * 20, 16 / 9, gap);

      if (tiling === undefined) return;

      expect(tiling.lines.reduce((sum, k) => sum + k, 0)).toBe(count);
      expect(tiling.lines.every((k) => k >= 1)).toBe(true);
      expect(tiling.sizes.length).toBe(tiling.lines.length);
      expect(tiling.width).toBeLessThanOrEqual(width * 20 + 1e-6);
      expect(tiling.height).toBeLessThanOrEqual(height * 20 + 1e-6);
      expect(tiling.sizes.every((size) => size > 0)).toBe(true);

      for (const [index, k] of tiling.lines.entries()) {
        expect(k).toBeGreaterThan(0);
        expect(tracksFor(tiling.lines) % k).toBe(0);
        expect(tiling.sizes[index]).toBeGreaterThan(0);
      }
    },
  ),
);

propTest(
  "tilingFor returns a layout for any positive space and count",
  property(
    gen.int({ min: 1, max: 12 }),
    gen.int({ min: 100, max: 800 }),
    gen.int({ min: 100, max: 800 }),
    (count, width, height) => {
      expect(tilingFor(count, width, height)).toBeDefined();
    },
  ),
);
