/**
 * What Sources, Cameras, Recording and Detection edit: the sources, the
 * names and order of cameras, what the server records and what Kestrel
 * looks for, as one `Settings` the server keeps in a single file. Each of
 * the four sections is saved on its own, so a save sends the settings as
 * last saved with that section's edits merged in, and the page tracks each
 * section's changes against what the server last sent.
 *
 * @module
 */
import {
  defaultClipHours,
  defaultContinuousHours,
  defaultDiskShare,
  defaultLimits,
  limitRanges,
  SourceId,
  type Camera,
  type KindInfo,
  type RecordingSettings,
  type Settings,
} from "@timmo001/kestrel-core";
import { Equal, Schema } from "effect";
import type { DetectionDraft } from "./detection-settings.ts";

export type Values = Record<string, string | number>;

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The sections that wait for a Save, each with its part of the settings. */
export type BufferedSection = "sources" | "cameras" | "recording" | "detection";

export const bufferedSections: ReadonlyArray<BufferedSection> = [
  "sources",
  "cameras",
  "recording",
  "detection",
];

/** A source as the page edits it. */
export interface Draft {
  /** Stays the same as its id is typed in, so it can be picked and found. */
  readonly key: string;
  id: string;
  kind: string;
  name: string;
  /** Whether the server runs it; one that's off keeps its settings. */
  enabled: boolean;
  settings: Values;
  cameras: Array<Values>;
  /** The secret settings saved on the server, which it doesn't send back. */
  readonly secrets: ReadonlyArray<string>;
  /** Whether the server has it, so its id can't change any more. */
  readonly saved: boolean;
}

/** Everything the four sections edit, and what they came from. */
export interface EditState {
  kinds: ReadonlyArray<KindInfo>;
  drafts: Array<Draft>;
  cameras: ReadonlyArray<Camera>;
  /** The sources whose cameras can send their clips to Kestrel. */
  uploadable: Set<string>;
  /** Each camera's name, by its id. */
  labels: Map<string, string>;
  /** The order cameras show in, by id, as saved or as you dragged it. */
  order: ReadonlyArray<string>;
  /** The cameras you've turned off, by id. */
  off: Set<string>;
  recording: Mutable<RecordingSettings>;
  detection: Array<DetectionDraft>;
  /** Search by description, saved with Detection. */
  search: Settings["search"];
  /** The version of the settings the page read, sent back with a save. */
  revision: string;
  /** The settings as the server last sent them, which leaving without saving goes back to. */
  saved: Settings | undefined;
}

/** What the server records and keeps when nothing's saved yet. */
const defaultRecording = (): Mutable<RecordingSettings> => ({
  cameras: [],
  folder: null,
  continuousHours: defaultContinuousHours,
  clipHours: defaultClipHours,
  diskShare: defaultDiskShare,
  limits: defaultLimits,
});

export const emptyState = (): EditState => ({
  kinds: [],
  drafts: [],
  cameras: [],
  uploadable: new Set(),
  labels: new Map(),
  order: [],
  off: new Set(),
  recording: defaultRecording(),
  detection: [],
  search: { enabled: false },
  revision: "",
  saved: undefined,
});

/** Takes the settings the server sent as what's edited, and as what leaving goes back to. */
export const adopt = (state: EditState, settings: Settings) => {
  state.saved = settings;
  state.drafts = settings.sources.map((source) => ({
    key: source.id,
    id: source.id,
    kind: source.kind,
    name: source.name,
    enabled: source.enabled,
    settings: { ...source.settings },
    cameras: source.cameras.map((camera) => ({ ...camera })),
    secrets: source.secrets,
    saved: true,
  }));
  state.labels = new Map(
    settings.cameras.map((each) => [each.camera, each.label]),
  );
  state.order = settings.order;
  state.off = new Set(settings.off);
  state.recording = {
    cameras: settings.recording.cameras,
    folder: settings.recording.folder,
    continuousHours: settings.recording.continuousHours,
    clipHours: settings.recording.clipHours,
    diskShare: settings.recording.diskShare,
    limits: { ...settings.recording.limits },
  };
  state.detection = settings.detection.map((each) => ({ ...each }));
  state.search = { ...settings.search };
  state.revision = settings.revision ?? "";
};

/** Everything as it's edited now, ready to send. */
export const payload = (state: EditState): Settings => ({
  sources: state.drafts.map((source) => ({
    id: source.id,
    kind: source.kind,
    name: source.name.trim(),
    enabled: source.enabled,
    settings: source.settings,
    cameras: source.cameras,
    secrets: [],
  })),
  cameras: [...state.labels].flatMap(([camera, label]) =>
    label.trim() === "" ? [] : [{ camera, label: label.trim() }],
  ),
  order: state.order,
  off: [...state.off],
  recording: state.recording,
  detection: state.detection,
  search: state.search,
  revision: state.revision,
});

type SavedSource = Settings["sources"][number];

/** A source as the page compares and sends it: without the secret names the server keeps. */
const plain = (source: SavedSource): SavedSource => ({
  id: source.id,
  kind: source.kind,
  name: source.name,
  enabled: source.enabled,
  settings: source.settings,
  cameras: source.cameras,
  secrets: [],
});

/**
 * What a save of `section` sends: the settings as last saved, with that
 * section's edits in place of its own part.
 */
export const merged = (
  state: EditState,
  section: BufferedSection,
): Settings | undefined => {
  const { saved } = state;

  if (saved === undefined) return undefined;

  const current = payload(state);

  const base = {
    sources: saved.sources.map(plain),
    cameras: saved.cameras,
    order: saved.order,
    off: saved.off,
    recording: saved.recording,
    detection: saved.detection,
    search: saved.search,
    revision: state.revision,
  };

  switch (section) {
    case "sources":
      return Object.assign(base, { sources: current.sources });
    case "cameras":
      return Object.assign(base, {
        cameras: current.cameras,
        order: current.order,
        off: current.off,
      });
    case "recording":
      return Object.assign(base, { recording: current.recording });
    case "detection":
      return Object.assign(base, {
        detection: current.detection,
        search: current.search,
      });
  }
};

/** The part of the settings a section edits, for telling whether it has changed. */
const partOf = (section: BufferedSection, settings: Settings) => {
  switch (section) {
    case "sources":
      return settings.sources.map(plain);
    case "cameras":
      return {
        cameras: settings.cameras.toSorted((a, b) =>
          a.camera.localeCompare(b.camera),
        ),
        order: settings.order,
        off: settings.off.toSorted(),
      };
    case "recording":
      return settings.recording;
    case "detection":
      return { detection: settings.detection, search: settings.search };
  }
};

type Part = ReturnType<typeof partOf>;

/**
 * Whether two values hold the same. Effect remembers the answer for a pair of
 * objects, and the page edits its objects in place, so each side is copied first.
 */
const same = <
  T extends Part | SavedSource | Settings["detection"][number] | undefined,
>(
  a: T,
  b: T,
) => Equal.equals(structuredClone(a), structuredClone(b));

/** Whether two settings are the same as far as `section` goes. */
export const sameIn = (section: BufferedSection, a: Settings, b: Settings) =>
  same(partOf(section, a), partOf(section, b));

/** Whether one source's draft differs from what the server has, or is new. */
export const sourceChanged = (state: EditState, source: Draft) => {
  const kept = state.saved?.sources.find((each) => each.id === source.key);

  if (kept === undefined || !source.saved) return true;

  return !same(
    plain(kept),
    plain({
      id: source.id,
      kind: source.kind,
      name: source.name.trim(),
      enabled: source.enabled,
      settings: source.settings,
      cameras: source.cameras,
      secrets: [],
    }),
  );
};

/** Whether one camera's detection differs from what the server has. */
export const detectionChanged = (state: EditState, camera: string) => {
  const kept = state.saved?.detection.find((each) => each.camera === camera);
  const now = state.detection.find((each) => each.camera === camera);

  return !same(kept, now);
};

const isSourceId = Schema.is(SourceId);

export const limitKeys = [
  "copyRate",
  "memoryFree",
  "memoryLimit",
  "cpuShare",
] as const;

/** What the page can tell is wrong with a section before it sends it. */
export const problems = (
  state: EditState,
  section: BufferedSection,
): ReadonlyArray<string> => {
  const { recording } = state;

  switch (section) {
    case "sources":
      return state.drafts.flatMap((source) =>
        isSourceId(source.id)
          ? []
          : [
              `${source.name.trim() || "A new source"} needs an id of lower-case letters, digits and dashes`,
            ],
      );

    case "recording":
      return [
        ...(
          [
            { what: "Continuous footage", value: recording.continuousHours },
            { what: "Clips", value: recording.clipHours },
          ] as const
        ).flatMap(({ what, value }) =>
          Number.isInteger(value) && value >= 1
            ? []
            : [`${what} needs a whole number of hours, 1 or more`],
        ),
        ...(recording.diskShare >= 1 && recording.diskShare <= 90
          ? []
          : ["The disk share needs to be from 1 to 90"]),
        ...(limitKeys.every(
          (key) =>
            recording.limits[key] >= limitRanges[key].minimum &&
            recording.limits[key] <= limitRanges[key].maximum,
        )
          ? []
          : ["Each background work limit needs to be in its range"]),
      ];

    case "cameras":
    case "detection":
      return [];
  }
};

/** The first of `base`, `base-2`, `base-3` and on that `taken` doesn't have. */
export const freeName = (base: string, taken: ReadonlyArray<unknown>) => {
  let name = base;

  for (let count = 2; taken.includes(name); count += 1) {
    name = `${base}-${count}`;
  }

  return name;
};
