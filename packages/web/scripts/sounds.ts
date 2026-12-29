/**
 * Writes the alert sounds, one WAV for each kind of alert, made here from
 * sine waves and noise rather than recorded, so there's nothing to license:
 * three marimba notes rising for a person, a knock for a parcel, a ding-dong
 * for the doorbell, a horn for a vehicle, a chirp for an animal, rustling
 * leaves for motion, a sonar ping for PIR, and a machine winding down for a
 * problem with the server. Each is brought to the same loudness as a phone's speaker plays it, so none
 * startles more than another. The noise
 * comes from a fixed seed, so running it again writes the same files.
 * Change a sound here and run `bun run sounds`; pass a folder to write them
 * there instead of `src/sounds/`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rate = 22_050;

/** A sound as samples from -1 to 1. */
type Samples = Float32Array;

const silence = (seconds: number): Samples =>
  new Float32Array(Math.round(seconds * rate));

/** Adds `part` into `into`, starting `at` seconds in. */
const mix = (into: Samples, part: Samples, at: number, gain = 1) => {
  const start = Math.round(at * rate);

  for (let index = 0; index < part.length; index++) {
    const target = start + index;

    if (target < into.length)
      into[target] = (into[target] ?? 0) + (part[index] ?? 0) * gain;
  }
};

/** A tone at `frequency` that dies away over `decay` seconds, as a struck bell or plucked string does. */
const struck = (
  frequency: number,
  seconds: number,
  decay: number,
  partials: ReadonlyArray<readonly [ratio: number, gain: number]> = [[1, 1]],
): Samples => {
  const out = silence(seconds);

  for (let index = 0; index < out.length; index++) {
    const time = index / rate;
    // A few milliseconds' rise, so it doesn't click
    const attack = Math.min(1, time / 0.004);

    out[index] =
      attack *
      partials.reduce(
        (sum, [ratio, gain]) =>
          sum +
          gain *
            Math.sin(2 * Math.PI * frequency * ratio * time) *
            // Higher partials fade sooner, as a bell's do
            Math.exp(-time / (decay / ratio ** 0.5)),
        0,
      );
  }

  return out;
};

/** A steady tone of `frequencies` together, rising and falling in `edge` seconds. */
const held = (
  frequencies: ReadonlyArray<number>,
  seconds: number,
  edge: number,
  wave: (phase: number) => number = Math.sin,
): Samples => {
  const out = silence(seconds);

  for (let index = 0; index < out.length; index++) {
    const time = index / rate;
    const envelope = Math.min(1, time / edge, (seconds - time) / edge);

    out[index] =
      (envelope *
        frequencies.reduce(
          (sum, frequency) => sum + wave(2 * Math.PI * frequency * time),
          0,
        )) /
      frequencies.length;
  }

  return out;
};

/** A seeded random number generator, mulberry32, so the noise is the same each run. */
const seeded = (seed: number) => {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/**
 * Noise through a band-pass filter whose centre moves from `from` to `to`
 * hertz, shaped by `envelope` over the sound's length.
 */
const sweptNoise = (
  seconds: number,
  from: number,
  to: number,
  envelope: (progress: number) => number,
  seed: number,
): Samples => {
  const out = silence(seconds);
  const random = seeded(seed);
  // A state-variable filter's two states
  let low = 0;
  let band = 0;

  for (let index = 0; index < out.length; index++) {
    const progress = index / out.length;
    const centre = from * (to / from) ** progress;
    const tune = 2 * Math.sin((Math.PI * centre) / rate);
    const input = random() * 2 - 1;

    low += tune * band;
    const high = input - low - 0.5 * band;
    band += tune * high;

    out[index] = band * envelope(progress);
  }

  return out;
};

/**
 * A knock on a door: the door's hollow thud and the knuckle's crack on top,
 * pitched where a phone's speaker still plays the thud.
 */
const knock = (seed: number): Samples => {
  const out = struck(210, 0.18, 0.05, [
    [1, 1],
    [2.3, 0.55],
    [3.9, 0.3],
  ]);

  mix(
    out,
    sweptNoise(0.03, 1800, 900, (progress) => (1 - progress) ** 2, seed),
    0,
    0.8,
  );

  return out;
};

/** A quick rising whistle, as a small bird chirps. */
const chirp = (from: number, to: number, seconds: number): Samples => {
  const out = silence(seconds);
  let phase = 0;

  for (let index = 0; index < out.length; index++) {
    const progress = index / out.length;

    phase += (2 * Math.PI * (from + (to - from) * progress ** 0.7)) / rate;
    out[index] = Math.sin(phase) * Math.sin(Math.PI * progress) ** 1.5;
  }

  return out;
};

/** Leaves rustling: high noise in quick, uneven bursts that swell and fade. */
const rustle = (seconds: number, seed: number): Samples => {
  const random = seeded(seed + 200);
  let level = 0;

  return sweptNoise(
    seconds,
    3200,
    2400,
    (progress) => {
      // Each grain's level drifts, so it flutters like leaves
      level += (random() - level) * 0.02;

      return Math.sin(Math.PI * progress) ** 1.5 * (0.3 + level);
    },
    seed,
  );
};

/** A triangle wave, softer than a square but brighter than a sine. */
const triangle = (phase: number) => (2 / Math.PI) * Math.asin(Math.sin(phase));

/**
 * A soft note whose pitch follows `frequency` over time, rising in `attack`
 * seconds and dying away over `decay`.
 */
const glide = (
  frequency: (time: number) => number,
  seconds: number,
  attack: number,
  decay: number,
): Samples => {
  const out = silence(seconds);
  let phase = 0;

  for (let index = 0; index < out.length; index++) {
    const time = index / rate;

    phase += (2 * Math.PI * frequency(time)) / rate;
    out[index] =
      Math.min(1, time / attack) *
      Math.exp(-Math.max(0, time - attack) / (decay * 4)) *
      Math.min(1, (seconds - time) / 0.03) *
      (0.7 * triangle(phase) + 0.3 * Math.sin(phase));
  }

  return out;
};

/** A marimba's partials: a wooden bar tuned so its overtones sit two octaves and a third up, and die fast. */
const marimba = [
  [1, 1],
  [3.93, 0.22],
  [9.2, 0.05],
] as const;

/** One soft marimba note, the mallet's knock on wood under it. */
const woodNote = (
  frequency: number,
  seconds: number,
  seed: number,
  decay = 0.22,
): Samples => {
  const out = struck(frequency, seconds, decay, marimba);

  mix(
    out,
    sweptNoise(0.02, 1800, 900, (progress) => (1 - progress) ** 3, seed),
    0,
    0.2,
  );

  return out;
};

const sounds = {
  /** Da-da-dum: three marimba notes rising through a major chord, a friendly "someone's here". */
  person: () => {
    const out = silence(1.25);

    mix(out, woodNote(440, 0.45, 1), 0);
    mix(out, woodNote(554.37, 0.45, 2), 0.13);
    mix(out, woodNote(659.25, 0.9, 3, 0.3), 0.26);

    return out;
  },
  /** Three knocks at the door. */
  parcel: () => {
    const out = silence(0.75);

    mix(out, knock(1), 0);
    mix(out, knock(2), 0.2);
    mix(out, knock(3), 0.4);

    return out;
  },
  /** Ding-dong: a door chime's two bells, the second lower and left to ring. */
  doorbell: () => {
    const out = silence(1.6);

    const bell = [
      [1, 1],
      [2, 0.35],
      [3, 0.12],
    ] as const;

    mix(out, struck(659.25, 0.9, 0.3, bell), 0);
    mix(out, struck(523.25, 1.2, 0.4, bell), 0.4);

    return out;
  },
  /** Two short, soft car horn beeps: two notes together, as most horns have. */
  vehicle: () => {
    const out = silence(0.7);

    // A horn's buzz, softened: the fundamental and its odd harmonics, rolled off
    const buzz = (phase: number) =>
      Math.sin(phase) + Math.sin(3 * phase) / 6 + Math.sin(5 * phase) / 15;

    mix(out, held([415, 495], 0.18, 0.015, buzz), 0);
    mix(out, held([415, 495], 0.26, 0.02, buzz), 0.3);

    return out;
  },
  /** Two bird chirps. */
  animal: () => {
    const out = silence(0.45);

    mix(out, chirp(2400, 3800, 0.09), 0);
    mix(out, chirp(2600, 4200, 0.11), 0.16);

    return out;
  },
  /** Leaves rustling twice, as a bush moves. */
  motion: () => {
    const out = silence(0.75);

    mix(out, rustle(0.28, 20), 0);
    mix(out, rustle(0.34, 21), 0.32);

    return out;
  },
  /** A sonar ping and its echo, for the sensor that feels for warmth. */
  PIR: () => {
    const out = silence(1.1);

    const ping = struck(1250, 0.6, 0.12, [
      [1, 1],
      [2, 0.15],
    ]);

    mix(out, ping, 0);
    mix(out, ping, 0.32, 0.3);

    return out;
  },
  /** Three falling notes, sliding down as a machine winds down: something's stopped working. */
  attention: () => {
    const out = silence(1.1);

    mix(
      out,
      glide(() => 659.25, 0.2, 0.01, 0.04),
      0,
    );
    mix(
      out,
      glide(() => 493.88, 0.2, 0.01, 0.04),
      0.22,
    );
    mix(
      out,
      glide((time) => 369.99 * 2 ** (-time * 1.6), 0.6, 0.01, 0.25),
      0.44,
    );

    return out;
  },
} as const;

/** A biquad filter's coefficients, normalised so `a0` is 1. */
interface Biquad {
  readonly b: readonly [number, number, number];
  readonly a: readonly [number, number];
}

const filter = (samples: Samples, { b, a }: Biquad): Samples => {
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  samples.forEach((x, index) => {
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;

    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[index] = y;
  });

  return out;
};

/**
 * ITU-R BS.1770's K-weighting at this rate: a shelf that lifts what the
 * ear hears as louder, then a high-pass, as loudness meters weigh sound.
 */
const kWeighting = (): ReadonlyArray<Biquad> => {
  const shelf = (() => {
    const tune = Math.tan((Math.PI * 1681.974450955533) / rate);
    const q = 0.7071752369554196;
    const high = 10 ** (3.999843853973347 / 20);
    const band = high ** 0.4996667741545416;
    const a0 = 1 + tune / q + tune * tune;

    return {
      b: [
        (high + (band * tune) / q + tune * tune) / a0,
        (2 * (tune * tune - high)) / a0,
        (high - (band * tune) / q + tune * tune) / a0,
      ],
      a: [(2 * (tune * tune - 1)) / a0, (1 - tune / q + tune * tune) / a0],
    } as const;
  })();

  const highPass = (() => {
    const tune = Math.tan((Math.PI * 38.13547087602444) / rate);
    const q = 0.5003270373238773;
    const a0 = 1 + tune / q + tune * tune;

    return {
      b: [1, -2, 1],
      a: [(2 * (tune * tune - 1)) / a0, (1 - tune / q + tune * tune) / a0],
    } as const;
  })();

  return [shelf, highPass];
};

/**
 * A phone speaker's roll-off: it plays little below about 400 hertz, so a
 * sound's bass counts for nothing there. Two Butterworth high-passes, as
 * steep as a small speaker falls away.
 */
const phoneSpeaker = (): ReadonlyArray<Biquad> => {
  const tune = Math.tan((Math.PI * 400) / rate);
  const q = Math.SQRT1_2;
  const a0 = 1 + tune / q + tune * tune;

  const highPass = {
    b: [1 / a0, -2 / a0, 1 / a0],
    a: [(2 * (tune * tune - 1)) / a0, (1 - tune / q + tune * tune) / a0],
  } as const;

  return [highPass, highPass];
};

/**
 * A sound's loudest momentary loudness, in LUFS, as it comes out of a
 * phone's speaker: the K-weighted level over the loudest 400 milliseconds,
 * as a meter reads a short sound. A sound shorter than that is measured
 * whole, as if padded with silence.
 */
const momentaryLoudness = (samples: Samples): number => {
  const weighted = [...phoneSpeaker(), ...kWeighting()].reduce(filter, samples);

  const window = Math.round(0.4 * rate);
  const step = Math.round(0.01 * rate);
  let loudest = 0;

  for (
    let start = 0;
    start === 0 || start + window <= weighted.length;
    start += step
  ) {
    let sum = 0;

    for (
      let index = start;
      index < Math.min(start + window, weighted.length);
      index++
    ) {
      sum += (weighted[index] ?? 0) ** 2;
    }

    loudest = Math.max(loudest, sum / window);
  }

  return -0.691 + 10 * Math.log10(loudest);
};

/**
 * How loud each sound is made: the same for all, so none startles more than
 * another, and loud enough to hear from a phone in a pocket or across a
 * room, as its own notification sounds are.
 */
const targetLoudness = -14;

/** The highest a sample may reach, a little under full scale. */
const ceiling = 0.89;

/** A sample at `gain`, untouched below three quarters of `ceiling`, then bent smoothly towards it. */
const limit = (value: number, gain: number) => {
  const scaled = value * gain;
  const knee = ceiling * 0.75;

  return Math.abs(scaled) <= knee
    ? scaled
    : Math.sign(scaled) *
        (knee +
          (ceiling - knee) *
            Math.tanh((Math.abs(scaled) - knee) / (ceiling - knee)));
};

/**
 * The sound brought to `targetLoudness`, with a short fade at the end. A
 * sound whose peaks would pass `ceiling` there is softly limited instead of
 * turned down, and turned up again for what the limiting took, so it stays
 * as loud as the rest.
 */
const finish = (samples: Samples): Samples => {
  const fade = Math.round(0.01 * rate);
  let gain = 10 ** ((targetLoudness - momentaryLoudness(samples)) / 20);

  // A sharp sound loses some loudness to the limiting; a few passes win it back
  for (let pass = 0; pass < 6; pass++) {
    const short =
      targetLoudness -
      momentaryLoudness(samples.map((value) => limit(value, gain)));

    if (short < 0.2) break;

    gain *= 10 ** (short / 20);
  }

  return samples.map(
    (value, index) =>
      limit(value, gain) * Math.min(1, (samples.length - index) / fade),
  );
};

/** 16-bit mono PCM in a WAV file. */
const wav = (samples: Samples): Uint8Array => {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);

  const text = (at: number, value: string) => {
    for (let index = 0; index < value.length; index++) {
      view.setUint8(at + index, value.charCodeAt(index));
    }
  };

  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);

  samples.forEach((value, index) => {
    view.setInt16(
      44 + index * 2,
      Math.round(Math.max(-1, Math.min(1, value)) * 32_767),
      true,
    );
  });

  return bytes;
};

const folder =
  process.argv[2] === undefined
    ? fileURLToPath(new URL("../src/sounds", import.meta.url))
    : path.resolve(process.argv[2]);

mkdirSync(folder, { recursive: true });

for (const [name, make] of Object.entries(sounds)) {
  writeFileSync(path.join(folder, `${name}.wav`), wav(finish(make())));
}

console.log(`Wrote ${Object.keys(sounds).length} sounds to ${folder}`);
