/**
 * The Settings page's sections and every setting in them, for the section
 * list and for finding one setting by its label or help text across all of
 * them. The labels and help are the ones the controls are drawn with, so what
 * a search matches is what the page says. Pure, so it builds without a page;
 * `settings.ts` draws the sections and acts on what's found. Copied from
 * Upkeep's `settings/sections.ts`.
 *
 * @module
 */
import {
  phArchive,
  phBell,
  phCrosshair,
  phFilmStrip,
  phHardDrives,
  phInfo,
  phLink,
  phVideoCamera,
} from "./icons.ts";

export const sectionIds = [
  "sources",
  "cameras",
  "recording",
  "detection",
  "notifications",
  "devices",
  "backups",
  "about",
] as const;

export type SectionId = (typeof sectionIds)[number];

export const isSection = (value: unknown): value is SectionId =>
  sectionIds.some((id) => id === value);

export interface Section {
  readonly title: string;
  /** What is in it, in a line, under its name in the list. */
  readonly hint: string;
  readonly icon: string;
  /** Whether its edits wait for a Save in its header, rather than applying at once. */
  readonly saves: boolean;
}

export const sections: Readonly<Record<SectionId, Section>> = {
  sources: {
    title: "Sources",
    hint: "Recorders, cameras, logins and clip uploads",
    icon: phHardDrives,
    saves: true,
  },
  cameras: {
    title: "Cameras",
    hint: "Order, names and which are shown",
    icon: phVideoCamera,
    saves: true,
  },
  recording: {
    title: "Recording",
    hint: "Cameras recorded, how long to keep and background limits",
    icon: phFilmStrip,
    saves: true,
  },
  detection: {
    title: "Detection",
    hint: "People, vehicles, animals, parcels, masks, zones and search",
    icon: phCrosshair,
    saves: true,
  },
  notifications: {
    title: "Notifications",
    hint: "Alerts, sounds and test alerts on this device",
    icon: phBell,
    saves: false,
  },
  devices: {
    title: "Devices",
    hint: "Paired browsers, phones and apps",
    icon: phLink,
    saves: false,
  },
  backups: {
    title: "Backups",
    hint: "Make, download and restore backups",
    icon: phArchive,
    saves: false,
  },
  about: {
    title: "About",
    hint: "Version, server, install and the app's address",
    icon: phInfo,
    saves: false,
  },
};

/** One setting a person can look for: what it is called, what it does, and where it is. */
export interface Setting {
  /** What marks it on the page: the `data-find` of its control. */
  readonly id: string;
  readonly section: SectionId;
  readonly label: string;
  readonly help: string;
  /** The source or camera to pick first, in a section that shows one at a time. */
  readonly sub?: string;
  /** That source's or camera's name, so a search by it finds its settings. */
  readonly subName?: string;
}

/** A setting a kind of source takes, as the source's editor draws it. */
interface FieldScope {
  readonly key: string;
  readonly label: string;
  readonly hint: string | null;
}

/** A source as Sources edits it. */
export interface SourceScope {
  /** Stays the same while its id is typed in. */
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly kindName: string;
  readonly fields: ReadonlyArray<FieldScope>;
  /** Whether it takes a list of cameras for you to fill in. */
  readonly cameraList: boolean;
  /** Whether the server has it, so its id can't change any more. */
  readonly saved: boolean;
  /** Whether its cameras can send their clips to Kestrel. */
  readonly uploads: boolean;
}

/** A camera as Cameras and Detection draw it. */
export interface CameraScope {
  readonly id: string;
  /** Its short label, as the page names it. */
  readonly name: string;
  /** The name of its source. */
  readonly source: string;
  /** Whether it has live video, which detection needs. */
  readonly live: boolean;
  /** Whether detection is on for it. */
  readonly detecting: boolean;
}

/** What Notifications shows right now, which depends on where push stands. */
export interface NotificationsScope {
  /** What to alert about. */
  readonly alerts: boolean;
  readonly sounds: boolean;
  readonly test: boolean;
  readonly cameras: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
  }>;
}

/** What the settings depend on: the sources and cameras, and what this device can do. */
export interface SettingsScope {
  /** The address the Android app opens, in the app alone. */
  readonly address: string | undefined;
  /** Whether the browser can install Kestrel as an app. */
  readonly installable: boolean;
  readonly sources: ReadonlyArray<SourceScope>;
  readonly cameras: ReadonlyArray<CameraScope>;
  readonly notifications: NotificationsScope;
}

const entry = (
  id: string,
  section: SectionId,
  label: string,
  help: string,
  sub?: { readonly id: string; readonly name: string },
): Setting => ({
  id,
  section,
  label,
  help,
  ...(sub !== undefined && { sub: sub.id, subName: sub.name }),
});

/** A source's own name for the settings, since a new one has none yet. */
export const sourceName = (source: Pick<SourceScope, "name">) =>
  source.name.trim() || "New source";

const sourceSettings = (source: SourceScope): ReadonlyArray<Setting> => {
  const sub = { id: source.key, name: sourceName(source) };
  const own = (part: string) => `source:${source.key}:${part}`;

  return [
    entry(
      `source:${source.key}`,
      "sources",
      sourceName(source),
      `${source.kindName} · ${source.id}`,
      sub,
    ),
    entry(
      own("run"),
      "sources",
      "Run",
      "Off keeps the source and its settings, but the server doesn't start it.",
      sub,
    ),
    entry(own("name"), "sources", "Name", "What the source is called.", sub),
    ...(source.saved
      ? []
      : [
          entry(
            own("id"),
            "sources",
            "Id",
            "Lower-case letters, digits and dashes, used in links; it can't change once saved",
            sub,
          ),
        ]),
    ...source.fields.map((field) =>
      entry(
        own(`field:${field.key}`),
        "sources",
        field.label,
        field.hint ?? "",
        sub,
      ),
    ),
    ...(source.cameraList
      ? [
          entry(
            own("cameras"),
            "sources",
            "Cameras",
            "Each camera's stream addresses. A camera needs a stream or a still.",
            sub,
          ),
        ]
      : []),
    ...(source.saved && source.uploads
      ? [
          entry(
            own("uploads"),
            "sources",
            "Send clips to Kestrel",
            "The camera sends its clips to Kestrel by FTP, and they're kept for the clip hours set under Recording. This changes the camera's FTP settings straight away.",
            sub,
          ),
        ]
      : []),
  ];
};

const detectionSettings = (camera: CameraScope): ReadonlyArray<Setting> => {
  const sub = { id: camera.id, name: camera.name };
  const own = (part: string) => `detection:${camera.id}:${part}`;

  return [
    entry(
      `detection:${camera.id}`,
      "detection",
      camera.name,
      "Looks for people, vehicles, animals and parcels while something moves outside the masks, and names the zone it's in.",
      sub,
    ),
    ...(camera.detecting
      ? [
          entry(
            own("stream"),
            "detection",
            "Stream",
            "Which of the camera's streams Kestrel reads. The small one is plenty, and far cheaper.",
            sub,
          ),
          entry(
            own("labels"),
            "detection",
            "Looks for",
            "People, vehicles, animals and parcels: which Kestrel finds on this camera.",
            sub,
          ),
          entry(
            own("areas"),
            "detection",
            "Masks and zones",
            "A mask leaves out what isn't watched, such as a road or a tree. A zone names where something was found, such as Drive.",
            sub,
          ),
        ]
      : []),
  ];
};

/** Every setting there is, for the sources and cameras and what this device can do. */
export const settingsOf = (scope: SettingsScope): ReadonlyArray<Setting> => [
  entry(
    "add-source",
    "sources",
    "Add source",
    "Add a recorder, a camera, a printer or a stream.",
  ),
  ...scope.sources.flatMap(sourceSettings),

  entry(
    "camera-order",
    "cameras",
    "Camera order",
    "The order cameras show in across the app. Drag one, or press the arrow keys on it.",
  ),
  ...scope.cameras.map((camera) =>
    entry(
      `camera:${camera.id}`,
      "cameras",
      camera.name,
      `${camera.source}: its name across the app, and whether it's shown.`,
    ),
  ),

  entry(
    "recording-cameras",
    "recording",
    "Cameras to record",
    "The server records these itself, from their live streams, beside what their sources keep.",
  ),
  entry(
    "continuous-hours",
    "recording",
    "Continuous footage, hours",
    "How long footage recorded all the time is kept. The oldest goes first.",
  ),
  entry(
    "clip-hours",
    "recording",
    "Clips, hours",
    "How long clips, recorded for a reason such as motion, are kept.",
  ),
  entry(
    "disk-share",
    "recording",
    "Disk share",
    "The most of the disk recordings may use, always leaving 5% free. Past it, what's furthest through its own hours goes first.",
  ),
  entry(
    "folder",
    "recording",
    "Folder",
    "Where recordings go, such as a share on a NAS. Empty uses recordings in the server's state folder.",
  ),
  entry(
    "copy-rate",
    "recording",
    "Copy rate, MB a second",
    "How fast copying recordings from sources may read. Background work waits while the machine or the server is past a limit; live view and recording never wait.",
  ),
  entry(
    "memory-free",
    "recording",
    "Memory kept free, %",
    "Background work waits while less of the machine's memory than this is free.",
  ),
  entry(
    "memory-limit",
    "recording",
    "Server memory, MB",
    "Background work waits while the server, go2rtc and ffmpeg use more than this.",
  ),
  entry(
    "cpu-share",
    "recording",
    "Server CPU, %",
    "Background work waits while the server uses more than this share of the CPU.",
  ),

  entry(
    "search",
    "detection",
    "Search by description",
    "Find things on Events by describing them. Keeps a small picture of each person, vehicle, animal and parcel found for 30 days on the server, and uses about 1.2 GB of memory while searching. From the first find, the detector also holds about 1 GB more for as long as it runs, as a camera with Parcels on already does. Turning it on first downloads a 221 MB model.",
  ),
  ...scope.cameras.filter((camera) => camera.live).flatMap(detectionSettings),

  entry(
    "device-push",
    "notifications",
    "This device",
    "Whether this device gets alerts pushed to it, even while Kestrel isn't open.",
  ),
  ...(scope.notifications.alerts
    ? [
        entry(
          "attention",
          "notifications",
          "Problems with the server",
          "Such as a source losing its connection or a disk failing",
        ),
        ...scope.notifications.cameras.map((camera) =>
          entry(
            `alerts:${camera.id}`,
            "notifications",
            camera.name,
            "Which kinds of event alert from this camera, and from where.",
          ),
        ),
      ]
    : []),
  ...(scope.notifications.sounds
    ? [
        entry(
          "sounds",
          "notifications",
          "Sounds",
          "Which alerts play a sound on this device, and a button to hear each.",
        ),
      ]
    : []),
  ...(scope.notifications.test
    ? [
        entry(
          "test-alert",
          "notifications",
          "Test alert",
          "Sends this device an alert from a real camera now, with its picture, sound and buttons, as one would arrive. A person, vehicle, animal or motion stays live for 20 seconds, then ends. Only this device gets it.",
        ),
      ]
    : []),

  entry(
    "pair-device",
    "devices",
    "Pair a device",
    "A one-time code, and a QR code to scan, to pair a browser, phone or app.",
  ),
  entry(
    "devices-list",
    "devices",
    "Paired devices",
    "The browsers, phones and apps that can use this server, each with Remove.",
  ),

  entry(
    "backup-make",
    "backups",
    "Make a backup",
    "The settings, the sources' logins, the server's id, its paired devices and its activity always go in. Recordings only do if you choose them.",
  ),
  entry(
    "backup-contents",
    "backups",
    "What goes in",
    "Settings only, with no recordings; the last 24 hours, with every camera's recordings from them; or recordings you choose.",
  ),
  entry(
    "backup-recordings",
    "backups",
    "Recordings",
    "With Choose: every camera's, or only some cameras'.",
  ),
  entry(
    "backup-days",
    "backups",
    "Days",
    "With Choose: every day of recordings, or the days between two.",
  ),
  entry(
    "backup-passphrase",
    "backups",
    "Passphrase",
    "Locks the backup, which holds the sources' logins. Restoring it needs this, and it can't be got back.",
  ),
  entry(
    "backup-kept",
    "backups",
    "Kept on the server",
    "In the backups folder, in the server's state folder. Copy them somewhere else too, so they outlast the machine.",
  ),
  entry(
    "backup-restore",
    "backups",
    "Restore from a file",
    "From a backup kept on the server, with its Restore button, or from a file on this device.",
  ),

  ...(scope.installable
    ? [
        entry(
          "install",
          "about",
          "Install Kestrel",
          "Open it in its own window, from your home screen or app list",
        ),
      ]
    : []),
  ...(scope.address === undefined
    ? []
    : [
        entry(
          "app-address",
          "about",
          "Kestrel's address",
          `Where this app opens Kestrel: ${scope.address}`,
        ),
      ]),
  entry(
    "about-version",
    "about",
    "Version",
    "This page's version and when it was built, and the server it talks to and its version.",
  ),
  entry("about-docs", "about", "Docs", "Kestrel's documentation."),
  entry(
    "about-notes",
    "about",
    "What's new",
    "Release notes, the changelog of Kestrel's newest releases.",
  ),
];

const words = (query: string) =>
  query.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * The settings a search finds: those whose label and help text hold every
 * word of it, the ones with the whole search at the start of their label
 * first, then those with every word in their label, then the rest, each in
 * the order given. A source's or camera's own name counts as help.
 */
export const find = (
  query: string,
  settings: ReadonlyArray<Setting>,
): ReadonlyArray<Setting> => {
  const wanted = words(query);

  if (wanted.length === 0) return [];

  const whole = wanted.join(" ");

  const rank = (setting: Setting) => {
    const label = setting.label.toLowerCase();

    if (label.startsWith(whole)) return 0;

    if (wanted.every((word) => label.includes(word))) return 1;

    const text = `${label} ${setting.help.toLowerCase()} ${(setting.subName ?? "").toLowerCase()}`;

    return wanted.every((word) => text.includes(word)) ? 2 : undefined;
  };

  return settings
    .flatMap((setting) => {
      const found = rank(setting);

      return found === undefined ? [] : [{ setting, found }];
    })
    .toSorted((a, b) => a.found - b.found)
    .map(({ setting }) => setting);
};
