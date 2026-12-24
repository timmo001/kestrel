/**
 * The command menu's index: every page, each camera's live view, each
 * source and its health, recordings by day and recent motion and PIR events
 * as options, plus a few safe actions, each weighted by its kind, the page
 * you're on and whether it needs you. Groundwork's ranking does the rest, as
 * https://groundwork.timmo.dev/components/overlays/#ranking sets out, with a
 * chip for each kind to narrow it. Pure, so it builds without a page;
 * `command-bar.ts` feeds it and acts on what's picked.
 */
import type { CommandChip, OptionItem } from "@timmo001/groundwork-ui";
import type {
  Attention,
  Camera,
  CameraEvent,
  SourceInfo,
} from "@timmo001/kestrel-core";
import {
  phBellRinging,
  phBookOpen,
  phCalendarBlank,
  phCamera,
  phCornersOut,
  phFilmStrip,
  phGauge,
  phGear,
  phHardDrives,
  phLightning,
  phPalette,
  phPersonSimpleWalk,
  phPlay,
  phVideoCamera,
  phWarningCircle,
} from "./icons.ts";
import {
  isSection,
  sectionIds,
  sections,
  type SectionId,
} from "./settings-sections.ts";

/** The app bar's pages, as the router names them. */
export type SearchPageName =
  | "live"
  | "recordings"
  | "events"
  | "sources"
  | "activity"
  | "whats-new"
  | "settings";

/** What the index is built from, as far as each part has loaded. */
export interface SearchData {
  /** The page showing, and the camera it's on where it has one. */
  readonly page: string;
  readonly camera?: string | undefined;
  readonly cameras: ReadonlyArray<
    Pick<
      Camera,
      | "id"
      | "source"
      | "name"
      | "label"
      | "channel"
      | "signal"
      | "enabled"
      | "recordings"
      | "events"
    >
  >;
  readonly sources: ReadonlyArray<
    Pick<SourceInfo, "id" | "kind" | "name" | "connection">
  >;
  readonly attention: ReadonlyArray<Attention>;
  /** The newest events first. */
  readonly events: ReadonlyArray<CameraEvent>;
  /** Today, `YYYY-MM-DD`, on the sources' clock. */
  readonly today: string;
  readonly themes: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
  }>;
}

/** The kinds of thing it finds, each a group, in the order they show. */
type Kind =
  "pages" | "cameras" | "sources" | "recordings" | "events" | "actions";

const groups: Record<Kind, string> = {
  pages: "Pages",
  cameras: "Cameras",
  sources: "Sources",
  recordings: "Recordings",
  events: "Events",
  actions: "Actions",
};

const groupOrder: ReadonlyArray<Kind> = [
  "pages",
  "cameras",
  "sources",
  "recordings",
  "events",
  "actions",
];

const kindIcon: Record<Kind, string> = {
  pages: phGauge,
  cameras: phVideoCamera,
  sources: phHardDrives,
  recordings: phFilmStrip,
  events: phBellRinging,
  actions: phPlay,
};

/** One chip for each kind, in the order the groups show. */
export const searchChips: ReadonlyArray<CommandChip> = groupOrder.map(
  (kind) => ({ value: kind, label: groups[kind], icon: kindIcon[kind] }),
);

/** How much each kind counts: the places looked for most rank highest. */
const kindWeight: Record<Kind, number> = {
  pages: 1.3,
  cameras: 1.2,
  sources: 1.1,
  recordings: 1,
  events: 0.9,
  actions: 0.8,
};

/** What the page you're on is about, such as the camera it shows. */
const aboutWeight = 1.6;

/** The kind the page you're on lists. */
const listWeight = 1.3;

/** Something that needs you: a source offline, storage low, a clock out. */
const needsYouWeight = 1.2;

/** A page of the app, as the search lists it. */
export interface SearchPage {
  readonly name: SearchPageName;
  readonly label: string;
  readonly icon: string;
  readonly kind?: Kind;
  readonly about: ReadonlyArray<string>;
}

const livePage: SearchPage = {
  name: "live",
  label: "Live",
  icon: phVideoCamera,
  kind: "cameras",
  about: [
    "watch the cameras now, live view, streams",
    "camera grid, layout, full screen, talk, move a camera",
  ],
};

export const searchPages: ReadonlyArray<SearchPage> = [
  livePage,
  {
    name: "recordings",
    label: "Recordings",
    icon: phFilmStrip,
    kind: "recordings",
    about: [
      "play back recorded video, footage, playback",
      "timeline by day, rewind, save a clip, download MP4",
    ],
  },
  {
    name: "events",
    label: "Events",
    icon: phBellRinging,
    kind: "events",
    about: [
      "motion and PIR detections, what happened, alerts",
      "people, vehicles, animals, parcels, clips",
    ],
  },
  {
    name: "sources",
    label: "Sources",
    icon: phHardDrives,
    kind: "sources",
    about: [
      "recorders and cameras' health, connection, offline",
      "disk, storage full, clock, firmware, details",
    ],
  },
  {
    name: "activity",
    label: "Activity",
    icon: phGauge,
    about: [
      "what the server is doing, recording, streams, load",
      "go2rtc, detector, background work",
    ],
  },
  {
    name: "whats-new",
    label: "What's new",
    icon: phBookOpen,
    about: [
      "release notes, changelog, latest releases, version",
      "what changed in an update",
    ],
  },
  {
    name: "settings",
    label: "Settings",
    icon: phGear,
    about: [
      "add or change a source, recorder login, camera names",
      "notifications, devices, backups, detection, about",
    ],
  },
];

/** The app bar page a page belongs to, for the button and the menu's mark. */
export const currentPage = (page: string): SearchPage =>
  searchPages.find(
    (entry) => entry.name === (page === "embed" ? "live" : page),
  ) ?? livePage;

/** An option's `value`, which `command-bar.ts` reads back. */
export type SearchValue =
  | { readonly kind: "page"; readonly page: SearchPageName }
  | { readonly kind: "settings"; readonly section: SectionId }
  | { readonly kind: "live"; readonly camera: string; readonly full: boolean }
  | {
      readonly kind: "recordings";
      readonly camera?: string;
      readonly date?: string;
      readonly at?: string;
    }
  | { readonly kind: "theme"; readonly theme: string }
  | { readonly kind: "mode"; readonly mode: string };

const encodeValue = (value: SearchValue) =>
  `${value.kind}:${new URLSearchParams(
    Object.entries(value).flatMap(([key, part]) =>
      key === "kind" || part === undefined ? [] : [[key, String(part)]],
    ),
  ).toString()}`;

/** What an option's `value` asks for, or `undefined` for one it doesn't know. */
export const decodeValue = (value: string): SearchValue | undefined => {
  const split = value.indexOf(":");
  const kind = value.slice(0, split);
  const params = new URLSearchParams(value.slice(split + 1));
  const read = (key: string) => params.get(key) ?? undefined;

  switch (kind) {
    case "page": {
      const page = searchPages.find((entry) => entry.name === read("page"));

      return page === undefined ? undefined : { kind, page: page.name };
    }

    case "settings": {
      const section = read("section");

      return isSection(section) ? { kind, section } : undefined;
    }

    case "live": {
      const camera = read("camera");

      return camera === undefined
        ? undefined
        : { kind, camera, full: read("full") === "true" };
    }

    case "recordings": {
      const camera = read("camera");
      const date = read("date");
      const at = read("at");

      return {
        kind,
        ...(camera !== undefined && { camera }),
        ...(date !== undefined && { date }),
        ...(at !== undefined && { at }),
      };
    }

    case "theme":
    case "mode": {
      const id = read(kind);

      return id === undefined
        ? undefined
        : kind === "theme"
          ? { kind, theme: id }
          : { kind, mode: id };
    }

    default:
      return undefined;
  }
};

/** The menu's `value` for the page showing. */
export const pageValue = (page: string) =>
  encodeValue({ kind: "page", page: currentPage(page).name });

/** A camera's short label: the name you gave it, else its own, with "Channel 3" as "Ch 3". */
const cameraName = (camera: SearchData["cameras"][number]) =>
  camera.label ??
  (camera.channel !== null && camera.name === `Channel ${camera.channel}`
    ? `Ch ${camera.channel}`
    : camera.name);

/** A day as words, such as `Today`, `Yesterday` or `Mon 30 Nov`. */
const dayName = (date: string, today: string, offset: number) => {
  if (offset === 0) return "Today";

  if (offset === 1) return "Yesterday";

  const day = new Date(`${date}T12:00:00Z`);

  return Number.isNaN(day.getTime()) || today === ""
    ? date
    : day.toLocaleDateString(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      });
};

/** The days before `today`, today first, `YYYY-MM-DD`. */
const lastDays = (today: string, count: number) => {
  const start = new Date(`${today}T12:00:00Z`);

  if (Number.isNaN(start.getTime())) return [];

  return Array.from({ length: count }, (_, offset) =>
    new Date(start.getTime() - offset * 86_400_000).toISOString().slice(0, 10),
  );
};

const modes = [
  { id: "auto", label: "Auto" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "darker", label: "Darker" },
];

/** How many recent motion and PIR events it lists. */
const eventCount = 20;

/** An option as the index builds it, with its kind to order it by. */
interface Entry {
  readonly kind: Kind;
  readonly option: OptionItem;
}

const entry = (
  kind: Kind,
  option: Omit<OptionItem, "group" | "weight">,
  weight: number,
): Entry => ({ kind, option: { ...option, group: groups[kind], weight } });

/**
 * The menu's options for the page showing: every group in a fixed order,
 * Pages first, with what the page is about first in each group, as the list
 * shows before anything is typed.
 */
export const searchOptions = (data: SearchData): ReadonlyArray<OptionItem> => {
  const here = currentPage(data.page);

  const sourceNames = new Map(
    data.sources.map((source) => [source.id, source.name]),
  );

  const names = new Map(
    data.cameras.map((camera) => [camera.id, cameraName(camera)]),
  );

  const weigh = (kind: Kind, about: boolean, needsYou = false) =>
    kindWeight[kind] *
    (about ? aboutWeight : kind === here.kind ? listWeight : 1) *
    (needsYou ? needsYouWeight : 1);

  const shown = data.cameras.filter((camera) => camera.enabled);
  const recorded = shown.filter((camera) => camera.recordings);

  const entries: Entry[] = [
    ...searchPages.map((page) => {
      const problems = page.name === "sources" ? data.attention.length : 0;

      return entry(
        "pages",
        {
          value: encodeValue({ kind: "page", page: page.name }),
          label: page.label,
          icon: page.icon,
          keywords: page.about,
          ...(problems > 0 && {
            description: `${problems} ${problems === 1 ? "needs" : "need"} you`,
          }),
        },
        kindWeight.pages * (page.name === here.name ? listWeight : 1),
      );
    }),

    ...sectionIds.map((id) =>
      entry(
        "pages",
        {
          value: encodeValue({ kind: "settings", section: id }),
          label: `Settings: ${sections[id].title}`,
          icon: sections[id].icon,
          description: sections[id].hint,
          keywords: ["settings", sections[id].title, sections[id].hint],
        },
        kindWeight.pages * (here.name === "settings" ? listWeight : 1) * 0.9,
      ),
    ),

    ...shown.map((camera) => {
      const source = sourceNames.get(camera.source) ?? camera.source;
      const name = cameraName(camera);

      return entry(
        "cameras",
        {
          value: encodeValue({ kind: "live", camera: camera.id, full: false }),
          label: name,
          icon: phVideoCamera,
          description: [
            source,
            ...(camera.signal === false ? ["No signal"] : []),
          ].join(" · "),
          keywords: [
            camera.id,
            camera.name,
            "watch this camera live, its live view and stream",
          ],
        },
        weigh("cameras", camera.id === data.camera, camera.signal === false),
      );
    }),

    ...data.sources.map((source) => {
      const problems = data.attention.filter(
        (item) => item.source === source.id,
      );

      const connected = source.connection.connected;

      return entry(
        "sources",
        {
          value: encodeValue({ kind: "page", page: "sources" }),
          label: source.name,
          icon:
            problems.length > 0 || !connected ? phWarningCircle : phHardDrives,
          description: [
            connected ? "Connected" : "Offline",
            ...problems.map((item) => item.message),
          ].join(" · "),
          keywords: [
            source.id,
            source.kind,
            "recorder or source health, connection, storage and clock",
            ...problems.map((item) => item.kind),
          ],
        },
        weigh("sources", false, problems.length > 0 || !connected),
      );
    }),

    ...lastDays(data.today, 7).map((date, offset) =>
      entry(
        "recordings",
        {
          value: encodeValue({
            kind: "recordings",
            ...(data.camera !== undefined && { camera: data.camera }),
            ...(offset > 0 && { date }),
          }),
          label: `Recordings: ${dayName(date, data.today, offset)}`,
          icon: phCalendarBlank,
          description: date,
          keywords: [date, "recorded video from this day, footage, playback"],
        },
        weigh("recordings", false) * (offset === 0 ? 1.1 : 1),
      ),
    ),

    ...data.events
      .filter(
        (event) =>
          (event.kind === "motion" || event.kind === "PIR") &&
          event.camera !== null &&
          event.active !== false,
      )
      .slice(0, eventCount)
      .map((event) => {
        const camera = event.camera ?? "";
        const at = event.time ?? undefined;
        const name = names.get(camera) ?? camera;

        return entry(
          "events",
          {
            value: encodeValue({
              kind: "recordings",
              camera,
              ...(at !== undefined && { date: at.slice(0, 10), at }),
            }),
            label: `${event.kind === "PIR" ? "PIR" : "Motion"} on ${name}`,
            icon: event.kind === "PIR" ? phPersonSimpleWalk : phLightning,
            description: (at ?? event.receivedAt)
              .slice(0, 19)
              .replace("T", " "),
            keywords: [
              camera,
              event.kind,
              "recent detection, play what happened, movement, someone there",
            ],
          },
          weigh("events", camera === data.camera),
        );
      }),

    ...actions(data, shown, recorded, weigh),
  ];

  const rank = new Map(groupOrder.map((kind, index) => [kind, index]));

  return entries
    .map((built, index) => ({ ...built, index }))
    .toSorted(
      (a, b) =>
        (rank.get(a.kind) ?? 0) - (rank.get(b.kind) ?? 0) ||
        (b.option.weight ?? 1) - (a.option.weight ?? 1) ||
        a.index - b.index,
    )
    .map(({ option }) => option);
};

/** The safe actions: a camera full screen, today's recordings, and the look. */
const actions = (
  data: SearchData,
  shown: SearchData["cameras"],
  recorded: SearchData["cameras"],
  weigh: (kind: Kind, about: boolean) => number,
): ReadonlyArray<Entry> => [
  ...shown.map((camera) =>
    entry(
      "actions",
      {
        value: encodeValue({ kind: "live", camera: camera.id, full: true }),
        label: `Open ${cameraName(camera)} full screen`,
        icon: phCornersOut,
        keywords: [camera.id, "watch one camera big, fill the screen"],
      },
      weigh("actions", camera.id === data.camera),
    ),
  ),

  ...(data.today === ""
    ? []
    : [
        entry(
          "actions",
          {
            value: encodeValue({
              kind: "recordings",
              ...(data.camera !== undefined && { camera: data.camera }),
            }),
            label: "Jump to today's recordings",
            icon: phFilmStrip,
            keywords: ["play back today, what happened today, footage"],
          },
          kindWeight.actions * listWeight,
        ),
        ...recorded.map((camera) =>
          entry(
            "actions",
            {
              value: encodeValue({
                kind: "recordings",
                camera: camera.id,
              }),
              label: `Play back ${cameraName(camera)} today`,
              icon: phCamera,
              keywords: [camera.id, "this camera's recordings today, footage"],
            },
            weigh("actions", camera.id === data.camera),
          ),
        ),
      ]),

  ...data.themes.map((theme) =>
    entry(
      "actions",
      {
        value: encodeValue({ kind: "theme", theme: theme.id }),
        label: `Theme: ${theme.name}`,
        icon: phPalette,
        keywords: ["change theme, colours, look, appearance"],
      },
      kindWeight.actions,
    ),
  ),

  ...modes.map((mode) =>
    entry(
      "actions",
      {
        value: encodeValue({ kind: "mode", mode: mode.id }),
        label: `Mode: ${mode.label}`,
        icon: phPalette,
        keywords: ["light or dark mode, appearance, look"],
      },
      kindWeight.actions,
    ),
  ),
];

/** The group a pasted link's or id's places show under. */
export const linkGroup = "This link";

/**
 * For a pasted camera or source id, or a Kestrel link with a `camera` in
 * it, the places it has, pinned above everything: the camera live and its
 * recordings on the link's day, or the source's health. Anything else gives
 * none.
 */
export const linkOptions = (
  query: string,
  data: Pick<SearchData, "cameras" | "sources" | "today">,
): ReadonlyArray<OptionItem> => {
  const text = query.trim();

  if (text === "") return [];

  let id = text;
  let date: string | undefined;
  let at: string | undefined;

  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);

      id = url.searchParams.get("camera") ?? "";
      date = url.searchParams.get("date") ?? undefined;
      at = url.searchParams.get("at") ?? undefined;
    } catch {
      return [];
    }
  }

  const pinned = (
    option: Omit<OptionItem, "group" | "pinned">,
  ): OptionItem => ({
    ...option,
    group: linkGroup,
    pinned: true,
  });

  const camera = data.cameras.find(
    (entry) => entry.id.toLowerCase() === id.toLowerCase(),
  );

  if (camera !== undefined) {
    const name = cameraName(camera);
    const day = date ?? (data.today === "" ? undefined : data.today);

    return [
      pinned({
        value: encodeValue({ kind: "live", camera: camera.id, full: false }),
        label: `Watch ${name} live`,
        icon: phVideoCamera,
        description: camera.id,
      }),
      ...(camera.recordings
        ? [
            pinned({
              value: encodeValue({
                kind: "recordings",
                camera: camera.id,
                ...(date !== undefined && { date }),
                ...(at !== undefined && { at }),
              }),
              label: `Play back ${name}${day === undefined ? "" : ` on ${day}`}`,
              icon: phFilmStrip,
              description: at ?? camera.id,
            }),
          ]
        : []),
    ];
  }

  const source = data.sources.find(
    (entry) => entry.id.toLowerCase() === id.toLowerCase(),
  );

  return source === undefined
    ? []
    : [
        pinned({
          value: encodeValue({ kind: "page", page: "sources" }),
          label: `${source.name}'s health`,
          icon: phHardDrives,
          description: source.id,
        }),
      ];
};
