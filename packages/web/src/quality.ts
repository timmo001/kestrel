/**
 * The quality picker Live and Recordings share: its three choices, and the
 * view a recording's clip plays as for one of them, at a speed.
 */
import { Schema } from "effect";
import { fullView, type View } from "./recording-player.ts";

const qualities = ["automatic", "clear", "fluent"] as const;

export type Quality = (typeof qualities)[number];

export const isQuality = Schema.is(Schema.Literals(qualities));

const labels = {
  automatic: "Automatic",
  clear: "Clear",
  fluent: "Fluent",
} satisfies Record<Quality, string>;

export const qualityLabel = (quality: Quality) => labels[quality];

/** The Quality menu's choices, each saying what it does on this page. */
export const qualityItems = (
  chosen: Quality,
  descriptions: Record<Quality, string>,
) =>
  qualities.map((value) => ({
    value,
    label: labels[value],
    description: descriptions[value],
    checked: value === chosen,
  }));

/** The choice after `quality`, as the Q key steps round them. */
export const nextQuality = (quality: Quality) =>
  qualities[(qualities.indexOf(quality) + 1) % qualities.length] ?? "automatic";

/** The fastest a browser plays a video: Chrome stops at 16. */
const browserFastest = 16;

/** How many times real time a recorder's full stream keeps up with across cameras, with some to spare. */
const fullStreamBudget = 14;

/** The server's part of a speed, as the browser can't play faster than 16 times. */
export const speedUpFor = (speed: number) => Math.ceil(speed / browserFastest);

/** Key frames only: one per this many seconds of recording, as about 16 a second is as many as show. */
export const keyEvery = (speed: number) => Math.max(1, Math.round(speed / 16));

/** Where a tile's clip comes from. */
export interface ClipSource {
  /** Whether it plays from its source, rather than from Kestrel's own file. */
  readonly remote: boolean;
  /** Whether its source can send it as the sub stream. */
  readonly sub: boolean;
  /** How many of the tiles showing play from that source, this one included. */
  readonly sharing: number;
}

/**
 * What a clip plays as. Up to the browser's fastest, the full stream at that
 * rate. Past it, the source's own fast forward: every key frame of the full
 * stream, one a second, which comes about 58 times faster than real time
 * where the whole stream comes at 17, sped up by the server to a rate the
 * browser can play.
 *
 * A recorder's full stream is shared, though, so it's over once more than
 * one tile plays from it and they ask for more than about 14 times in all.
 * Then Automatic takes the small sub stream where there is one, which comes
 * 100 to 200 times faster than real time, and Clear key frames of the full
 * one. Fluent takes the sub stream wherever a source can send it, and
 * otherwise key frames from 4 times up. One camera alone is never over, and
 * Kestrel's own files are the main stream whichever is asked for.
 */
export const viewFor = (
  quality: Quality,
  speed: number,
  clip: ClipSource,
): View => {
  const speedUp = speedUpFor(speed);

  const full: View =
    speedUp > 1 ? { stream: "main", speedUp, every: 1 } : fullView;

  const keys: View = { stream: "main", speedUp, every: keyEvery(speed) };
  const sub: View = { stream: "sub", speedUp };

  if (quality === "fluent") {
    if (clip.remote && clip.sub) return sub;

    return speed >= 4 ? keys : full;
  }

  const over =
    clip.remote && clip.sharing > 1 && speed * clip.sharing > fullStreamBudget;

  if (!over) return full;

  if (quality === "clear") return keys;

  return clip.sub ? sub : full;
};
