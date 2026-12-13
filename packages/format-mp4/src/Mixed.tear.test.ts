/**
 * Property tests for repairing H.264 with two pictures woven into it: key
 * frame sizes split where the two sizes are far apart, the two pictures'
 * SPSs read back as their sizes, and the repair keeps only the main
 * picture's frames, in order, however the camera interleaves the other's.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { keyFrameOf, mixedOf, repairer, splitOf } from "./Mixed.ts";

const bitWriter = () => {
  const bits: Array<number> = [];

  const put = (value: number, count: number) => {
    for (let index = count - 1; index >= 0; index--) {
      bits.push(Math.floor(value / 2 ** index) % 2);
    }
  };

  const exp = (value: number) => {
    const body = (value + 1).toString(2);

    put(0, body.length - 1);
    put(value + 1, body.length);
  };

  const bytes = () => {
    const out: Array<number> = [];

    for (let at = 0; at < bits.length; at += 8) {
      let byte = 0;

      for (let index = 0; index < 8; index++) {
        byte = byte * 2 + (bits[at + index] ?? 0);
      }

      out.push(byte);
    }

    return out;
  };

  return { put, exp, bytes };
};

interface Picture {
  readonly widthMbs: number;
  readonly heightMbs: number;
  readonly cropBottom: number;
}

interface Layout {
  readonly profile: number;
  readonly frameBits: number;
  readonly pocType: number;
  readonly pocBits: number;
  readonly main: Picture;
  readonly other: Picture;
}

const spsOf = (layout: Layout, picture: Picture) => {
  const writer = bitWriter();

  writer.put(layout.profile, 8);
  writer.put(0, 8);
  writer.put(40, 8);
  writer.exp(0);

  if (layout.profile === 100) {
    writer.exp(1);
    writer.exp(0);
    writer.exp(0);
    writer.put(0, 1);
    writer.put(0, 1);
  }

  writer.exp(layout.frameBits - 4);
  writer.exp(layout.pocType);

  if (layout.pocType === 0) {
    writer.exp(layout.pocBits);
  } else if (layout.pocType === 1) {
    writer.put(0, 1);
    writer.exp(0);
    writer.exp(0);
    writer.exp(2);
    writer.exp(1);
    writer.exp(1);
  }

  writer.exp(1);
  writer.put(0, 1);
  writer.exp(picture.widthMbs - 1);
  writer.exp(picture.heightMbs - 1);
  writer.put(1, 1);
  writer.put(1, 1);

  if (picture.cropBottom > 0) {
    writer.put(1, 1);
    writer.exp(0);
    writer.exp(0);
    writer.exp(0);
    writer.exp(picture.cropBottom);
  } else {
    writer.put(0, 1);
  }

  writer.put(0, 1);
  writer.put(1, 1);

  return new Uint8Array([0x67, ...writer.bytes()]);
};

const ppsUnit = new Uint8Array([0x68, 0xce, 0x0f, 0xc8]);

const sliceOf = (
  layout: Layout,
  intra: boolean,
  frame: number,
  pad: number,
) => {
  const writer = bitWriter();

  writer.exp(0);
  writer.exp(intra ? 7 : 5);
  writer.exp(0);
  writer.put(frame, layout.frameBits);

  return new Uint8Array([
    intra ? 0x65 : 0x41,
    ...writer.bytes(),
    ...Array.from({ length: pad }, () => 0xaa),
  ]);
};

const picture = gen.record({
  widthMbs: gen.int({ min: 2, max: 60 }),
  heightMbs: gen.int({ min: 2, max: 40 }),
  cropBottom: gen.constantFrom(0, 0, 4),
});

const layout = gen
  .record({
    profile: gen.constantFrom(66, 77, 100),
    frameBits: gen.int({ min: 4, max: 8 }),
    pocType: gen.constantFrom(0, 1, 2),
    pocBits: gen.int({ min: 0, max: 6 }),
    big: picture,
    small: picture,
  })
  .map(({ big, small, ...rest }): Layout => ({
    ...rest,
    main: {
      ...big,
      widthMbs: big.widthMbs + 20,
      heightMbs: big.heightMbs + 10,
    },
    other: {
      ...small,
      widthMbs: Math.min(small.widthMbs, 15),
      heightMbs: Math.min(small.heightMbs, 10),
    },
  }));

propTest(
  "SPSs of two pictures give the larger as the main one, with its size",
  property(layout, (setup) => {
    const mixed = mixedOf(
      [spsOf(setup, setup.other), spsOf(setup, setup.main), ppsUnit],
      200,
    );

    expect(mixed).toBeDefined();
    expect(mixed?.width).toBe(setup.main.widthMbs * 16);

    expect(mixed?.height).toBe(
      setup.main.heightMbs * 16 - 2 * setup.main.cropBottom,
    );

    expect(mixed?.frameBits).toBe(setup.frameBits);
    expect(mixed?.pps).toBe(0);
  }),
);

const keySize = gen.int({ min: 4, max: 6 });

propTest(
  "key frame sizes in two clusters split between them",
  property(
    gen.array(keySize, { minLength: 1, maxLength: 8 }),
    gen.array(keySize, { minLength: 1, maxLength: 8 }),
    gen.constantFrom(3.5, 4, 10, 100),
    gen.int({ min: 0, max: 3 }),
    (lows, highs, ratio, zeros) => {
      const small = lows.map((size) => size * 100);
      const large = highs.map((size) => Math.ceil(size * 100 * ratio * 1.5));

      const split = splitOf([
        ...small,
        ...large,
        ...Array.from({ length: zeros }, () => 0),
      ]);

      expect(split).toBeDefined();
      expect(split ?? 0).toBeGreaterThan(Math.max(...small));
      expect(split ?? 0).toBeLessThan(Math.min(...large));
    },
  ),
);

propTest(
  "key frame sizes within a factor of three do not split",
  property(
    gen.array(gen.int({ min: 100, max: 299 }), { minLength: 0, maxLength: 10 }),
    (sizes) => {
      expect(splitOf(sizes)).toBeUndefined();
    },
  ),
);

type Step = {
  which: "main" | "other";
  key: boolean;
  padKind: number;
  sps: boolean;
};

const step = gen.record({
  which: gen.constantFrom("main", "main", "main", "other"),
  key: gen.bool(),
  padKind: gen.int({ min: 0, max: 4 }),
  sps: gen.bool(),
});

const run = (setup: Layout, steps: ReadonlyArray<Step>) => {
  const mixed = mixedOf(
    [spsOf(setup, setup.main), spsOf(setup, setup.other), ppsUnit],
    200,
  );

  expect(mixed).toBeDefined();

  if (mixed === undefined) return;

  const repair = repairer(mixed);
  const wrap = 2 ** setup.frameBits;
  const counters = { main: 0, other: 0 };
  const origin = new Map<Uint8Array, { index: number; main: boolean }>();
  const kept: Array<number> = [];
  const mains: Array<number> = [];

  // The main picture's key frame comes first, as a recording starts there
  const all: Array<Step> = [
    { which: "main", key: true, padKind: 0, sps: true },
    ...steps,
  ];

  all.forEach((each, index) => {
    const intra = each.key;
    const number = intra ? 0 : counters[each.which] % wrap;

    counters[each.which] = number + 1;

    const big = each.which === "main";
    const pad = intra ? (big ? 400 : 40) : big ? 40 : 4;
    const data = sliceOf(setup, intra, number, pad + each.padKind);

    const units = [
      ...(intra || each.sps
        ? [spsOf(setup, each.sps ? setup.main : setup.other), ppsUnit]
        : []),
      data,
    ];

    origin.set(data, { index, main: big });

    if (big) mains.push(index);

    const result = repair(units, data.length);

    if (result === undefined) return;

    const slices = result.units.filter(
      (unit) => origin.get(unit) !== undefined,
    );

    expect(slices.length).toBe(1);

    const found = origin.get(slices[0] ?? data);

    expect(found?.main).toBe(true);
    kept.push(found?.index ?? -1);

    const sets = result.units.filter((unit) => origin.get(unit) === undefined);

    expect(sets.length).toBe(result.key ? 2 : 0);

    if (result.key) {
      expect([...(result.units[0] ?? [])]).toEqual([
        ...spsOf(setup, setup.main),
      ]);
    }
  });

  expect(kept[0]).toBe(0);
  expect(kept).toEqual(kept.toSorted((a, b) => a - b));
  expect(new Set(kept).size).toBe(kept.length);
};

propTest(
  "the repair keeps only the main picture's frames, in order",
  property(
    layout,
    gen.array(step, { minLength: 1, maxLength: 40 }),
    (setup, steps) => {
      run(setup, steps);
    },
  ),
);

propTest(
  "a key frame stands alone with the main picture's parameter sets",
  property(layout, (setup) => {
    const mixed = mixedOf(
      [spsOf(setup, setup.main), spsOf(setup, setup.other), ppsUnit],
      200,
    );

    if (mixed === undefined) return;

    const out = keyFrameOf(mixed, [
      spsOf(setup, setup.other),
      ppsUnit,
      sliceOf(setup, true, 0, 10),
    ]);

    expect(out.length).toBe(3);
    expect([...(out[0] ?? [])]).toEqual([...spsOf(setup, setup.main)]);
  }),
);
