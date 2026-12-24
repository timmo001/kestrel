/** A parcel look waits behind one find at most, not behind them all. */
import { expect, test } from "bun:test";

import { turns } from "./Turns.ts";

test("an urgent turn goes before those waiting", async () => {
  const turn = turns();
  const order: Array<string> = [];

  const take = (name: string) => async () => {
    await Promise.resolve();
    order.push(name);
  };

  await Promise.all([
    turn(take("find 1")),
    turn(take("find 2")),
    turn(() => Promise.reject(new Error("broke"))).catch(() => {}),
    turn(take("find 3")),
    turn(take("parcel"), true),
  ]);

  expect(order).toEqual(["find 1", "parcel", "find 2", "find 3"]);
});
