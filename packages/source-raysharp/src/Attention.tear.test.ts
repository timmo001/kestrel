/**
 * Property tests: what needs you about a recorder follows its connection,
 * disks and signal, one item for each thing wrong.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import type { Connection } from "@timmo001/kestrel-core";
import type {
  DiskState,
  RecorderStatus,
} from "@timmo001/kestrel-protocol-raysharp";
import { expect } from "bun:test";
import { attentionFor } from "./Attention.ts";

const source = { id: "recorder", name: "Recorder" };

const connection = gen
  .tuple(
    gen.bool(),
    gen.option(gen.constantFrom("2026-12-01T00:00:00")),
    gen.option(gen.constantFrom("timed out")),
  )
  .map(([connected, since, error]): Connection => ({
    connected,
    since: since ?? null,
    error: error ?? null,
  }));

const status = gen
  .tuple(
    gen.array(
      gen.constantFrom<DiskState>(
        "none",
        "ok",
        "unformatted",
        "format error",
        "full",
        "bad",
        "unknown",
      ),
      { minLength: 0, maxLength: 3 },
    ),
    gen.array(gen.bool(), { minLength: 0, maxLength: 4 }),
  )
  .map(([disks, losses]): RecorderStatus => ({
    time: null,
    disks: disks.map((state, index) => ({ disk: index + 1, state })),
    channels: losses.map((videoLoss, index) => ({
      channel: index + 1,
      recordingEnabled: true,
      recording: true,
      recordingMode: "normal",
      motionEnabled: true,
      motion: false,
      videoLoss,
    })),
  }));

propTest(
  "a recorder that can't be reached gives one alert, and nothing before its first try",
  property(connection, gen.option(status), (link, latest) => {
    const items = attentionFor(source, link, latest ?? null, new Set([1, 2]));

    if (!link.connected && link.since === null) {
      expect(items).toEqual([]);
    } else if (!link.connected) {
      expect(items.map((each) => each.kind)).toEqual(["connection"]);
      expect(items[0]?.level).toBe("alert");
    } else if (latest === undefined || latest === null) {
      expect(items).toEqual([]);
    }
  }),
);

propTest(
  "each disk not ok and each channel that had a signal and lost it gets one item",
  property(
    status,
    gen.uniqueArray(gen.int({ min: 1, max: 5 }), {
      minLength: 0,
      maxLength: 3,
    }),
    (latest, had) => {
      const items = attentionFor(
        source,
        { connected: true, since: "2026-12-01T00:00:00", error: null },
        latest,
        new Set(had),
      );

      expect(items.filter((each) => each.kind === "storage").length).toBe(
        latest.disks.filter((disk) => disk.state !== "ok").length,
      );

      expect(items.filter((each) => each.kind === "signal").length).toBe(
        latest.channels.filter(
          (channel) => channel.videoLoss && had.includes(channel.channel),
        ).length,
      );
    },
  ),
);
