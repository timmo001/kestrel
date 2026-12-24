import { expect, test } from "bun:test";
import { bestFrames } from "./BestFrame.ts";
import type { Box } from "./Protocol.ts";

const shot = (name: string, box: Box, score = 0.8) => ({ name, box, score });

test("a whole, large, sure look beats a small one and one the edge cuts off", () => {
  const best = bestFrames<ReturnType<typeof shot>>();

  best.see(1, shot("small", [0.4, 0.4, 0.5, 0.6]));
  best.see(1, shot("whole", [0.3, 0.2, 0.6, 0.9]));
  best.see(1, shot("unsure", [0.3, 0.2, 0.6, 0.9], 0.4));
  best.see(1, shot("cut off", [0, 0.1, 0.5, 1]));

  expect(best.take(1)?.name).toBe("whole");
  expect(best.take(1)).toBeUndefined();
});

test("a track only ever seen cut off keeps its largest look", () => {
  const best = bestFrames<ReturnType<typeof shot>>();

  best.see(1, shot("entering", [0, 0.4, 0.1, 0.6]));
  best.see(1, shot("close by", [0, 0.2, 0.4, 1]));

  expect(best.take(1)?.name).toBe("close by");
});
