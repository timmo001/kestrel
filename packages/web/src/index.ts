/**
 * The page script, the app's shell: the fonts, the theme and the
 * components, the connection banner and what needs you, then the app bar's
 * pages (Live, Recordings, Events, Sources and Activity), one shown at a time from the
 * address, each from a module of its own, and Live's embed, Live with nothing
 * of the app around it. The service worker keeps the shell so the app starts
 * offline.
 */
// Settings saved under the app's old name, carried over before any are read
import "./renamed.ts";
// Every theme's fonts; a browser only downloads the ones in use
import "@fontsource-variable/mona-sans";
import "@fontsource-variable/inter";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/jetbrains-mono";
import "@timmo001/groundwork-tokens/themes.css";
import "./index.css";
import "@timmo001/groundwork-ui";
import {
  version,
  type Attention,
  type Camera,
  type CameraEvent,
  type SourceInfo,
} from "@timmo001/kestrel-core";
import { connectPwa } from "@timmo001/groundwork-pwa/view";
import { watchVersion } from "@timmo001/groundwork-pwa/update";
import { pageTheme } from "@timmo001/groundwork-tokens/page";
import {
  createIcon,
  fillWindow,
  on,
  overlayControls,
  type OverlayControlsOptions,
  withViewTransition,
} from "@timmo001/groundwork-ui";
import { Equal, Schema } from "effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import config from "../pwa.config.ts";
import { connectAndroidApp } from "./android-app.ts";
import { call, listenForEvents, onMismatched, onUnpaired } from "./api.ts";
import { commandBar } from "./command-bar.ts";
import {
  forgetCameras,
  keptCameras,
  loadCameras,
  recordedCameras,
} from "./cameras.ts";
import { eventsPage } from "./events.ts";
import { homeAssistantSidebar } from "./home-assistant.ts";
import { installOffer } from "./install.ts";
import {
  phBellRinging,
  phBookOpen,
  phDotsThreeVertical,
  phFilmStrip,
  phGauge,
  phGear,
  phHardDrives,
  phVideoCamera,
} from "./icons.ts";
import { livePage } from "./live.ts";
import { followAlertSounds } from "./alert-sounds.ts";
import { pairPage } from "./pair.ts";
import { recordingsPage } from "./recordings.ts";
import {
  askedAgainEvent,
  currentLocation,
  href,
  navigate,
  type Location,
} from "./router.ts";
import { barDragIgnore, find, isoDay } from "./shared.ts";
import { settingsPage } from "./settings.ts";
import { activityPage } from "./activity.ts";
import { whatsNewDot, whatsNewPage } from "./whats-new.ts";
import { attentionAlert, isStorageNote, sourcesPage } from "./sources.ts";
import { sourceTime } from "./source-clock.ts";
import {
  pickerOptions,
  themeDocuments,
  themeSettings,
  themes,
} from "./theme.ts";

// The theme picker in the app bar: Kestrel's own theme, then every Groundwork
// theme and mode, with nothing to import, so it's always one of those listed
const theme = pageTheme({
  ...themeSettings,
  themes,
  documents: themeDocuments,
});

const isThemeMode = Schema.is(
  Schema.Literals(["auto", "light", "dark", "darker"]),
);

const themePicker = document.querySelector("gw-theme-picker");

const showTheme = () => {
  if (themePicker === null) return;

  const { mode, theme: current, only } = theme.state();

  themePicker.mode = mode;
  themePicker.theme = current;
  themePicker.scheme = only ?? "";
  themePicker.themes = pickerOptions;
};

theme.subscribe(showTheme);

showTheme();

if (themePicker !== null) {
  on(themePicker, "mode", (event) => {
    if (isThemeMode(event.detail.mode)) theme.setMode(event.detail.mode);
  });
  on(themePicker, "theme", (event) => theme.setTheme(event.detail.id));
}

// The command bar in the app bar, on Cmd+K or Ctrl+K: every page, camera,
// source, day of recordings and recent event, and the theme
const commands = commandBar({
  setTheme: (id) => theme.setTheme(id),
  setMode: (mode) => {
    if (isThemeMode(mode)) theme.setMode(mode);
  },
});

commands.update({ themes });

/** The newest motion and PIR events, for the command bar. */
let recentEvents: ReadonlyArray<CameraEvent> = [];

const keepEvents = (more: ReadonlyArray<CameraEvent>) => {
  const newest = more
    .filter((event) => event.kind === "motion" || event.kind === "PIR")
    .slice(0, 50);

  // A page that comes back reads events it already has again
  recentEvents = [
    ...newest,
    ...recentEvents.filter(
      (kept) => !newest.some((event) => Equal.equals(event, kept)),
    ),
  ].slice(0, 50);
  commands.update({ events: recentEvents });
};

const pwa = connectPwa(config);

const install = installOffer(pwa);

// Connection: a banner while the server can't be reached. A source it can't
// reach is in the attention list instead, from the source itself
const offline = find("gw-banner", "offline");

const offlineMessage = document.querySelector("p.offline-message");

/** Whether the server has said this browser isn't paired, which the Pair page sorts out. */
let unpaired = false;

/** The sources, or null when the server itself can't be reached. */
const showConnection = async () => {
  const sources = await call((api) => api.sources.list()).catch(() => null);

  if (offline !== null) offline.open = sources === null && !unpaired;

  if (offlineMessage !== null && sources === null) {
    offlineMessage.textContent = "Can't reach the server. Trying again…";
  }

  return sources;
};

// What needs you, from the server's attention list: alerts first, then
// passive notes, above every page. A passive storage note, such as a full
// disk, shows in its source's Storage card instead, and a source that can't
// be reached says so over its cameras on the Live page where it has any.
const attentionStack = find("gw-stack", "attention");

const fetchAttention = (): Promise<ReadonlyArray<Attention>> =>
  call((api) => api.attention.list()).catch(() => []);

/** Whether a problem shows over its source's cameras rather than above the page. */
const onTiles = (item: Attention) =>
  item.kind === "connection" &&
  (cameras ?? []).some((camera) => camera.source === item.source);

const showAttention = (all: ReadonlyArray<Attention>) => {
  commands.update({ attention: all });

  const items = all.filter((item) => !isStorageNote(item) && !onTiles(item));

  live.showProblems(
    new Map(
      all.flatMap((item) =>
        onTiles(item) ? [[item.source, item.message] as const] : [],
      ),
    ),
  );

  if (attentionStack === null) return;

  // Hidden when empty, so it leaves no gap above the page
  attentionStack.hidden = items.length === 0;
  attentionStack.replaceChildren(
    ...items
      .toSorted((a, b) =>
        a.level === b.level ? 0 : a.level === "alert" ? -1 : 1,
      )
      .map(attentionAlert),
  );
};

// Both players' controls fit themselves to the fewest rows, and on a phone
// on its side or full screen go over the picture as a video player's,
// staying while paused. Turning a phone on its side takes the player full
// screen, with Recordings' timeline
for (const bar of document.querySelectorAll("gw-control-bar")) {
  if (!bar.classList.contains("player-controls")) continue;

  // The help both players share, written once
  for (const slot of bar.querySelectorAll("template[data-help]")) {
    const shared = document.querySelector(
      `template#help-${slot.getAttribute("data-help") ?? ""}`,
    );

    if (shared instanceof HTMLTemplateElement) {
      slot.replaceWith(shared.content.cloneNode(true));
    }
  }

  const player = bar.closest(".playback-view, .live-stage");

  if (!(player instanceof HTMLElement)) continue;

  bar.moreIcon = phDotsThreeVertical;

  // Recordings' own: in full screen on a touch screen only the cameras show,
  // and a tap shows or hides the bar with the timeline
  const timeline = player.querySelector(".timeline");

  const controls: OverlayControlsOptions = {
    fullscreen: player,
    stays: () =>
      (
        bar.querySelector(".control-play, .live-play")?.getAttribute("label") ??
        ""
      ).startsWith("Play"),
    // A press on a camera picks, plays or pauses it
    pressable: ".live-tile, .player-tile, .player-video",
    // A pull down on the bar itself moves it
    ignore: barDragIgnore,
  };

  overlayControls(
    bar,
    timeline instanceof HTMLElement
      ? { ...controls, touch: { along: timeline } }
      : controls,
  );
}

// Both players fill the window under whatever shows above them
fillWindow(
  ...[
    find("div", "live-stage"),
    find("div", "playback-view"),
    find("section", "settings-page"),
  ].filter((found) => found !== null),
);

// Each page is a module of its own
const live = livePage();
let cameras: ReadonlyArray<Camera> | undefined;

// Recordings: its cameras, day and the time to play from live in the address
const recordings = recordingsPage({
  onPick: (search) => navigate(href("recordings", { search })),
});

// The address asked for again, as by Recordings in the bar or the command
// bar's today: the day shown may have passed while it stayed the same
window.addEventListener(askedAgainEvent, () => {
  if (currentPage === "recordings") recordings.again();
});

// Events: a clip plays on the Recordings page, on its own day and camera,
// and an event plays its camera from when it happened
const events = eventsPage({
  onPlay: (clip) =>
    navigate(
      href("recordings", {
        search: {
          camera: clip.camera,
          date: clip.begin.slice(0, 10),
          at: clip.begin,
        },
      }),
    ),
  onOpen: (camera, at) =>
    navigate(
      href("recordings", {
        search: { camera, date: at.slice(0, 10), at },
      }),
    ),
  onSearch: (q) =>
    navigate(href("events", { search: q === undefined ? {} : { q } })),
});

const sources = sourcesPage();

const activity = activityPage();

const whatsNew = whatsNewPage();

// Beside the word, so it stays with it in the bar's menu, where the link is wide
find("a", "settings-link")?.querySelector("span")?.append(whatsNewDot());

/** Shows the cameras again after a save, with their new names, and any new ones. */
const reloadCameras = async () => {
  const known = await loadCameras().catch(() => cameras ?? []);

  cameras = known;
  commands.update({ cameras: known });
  recordings.start(today, recordedCameras(known));

  const list = await showConnection();

  if (list !== null) await showSources(list);

  if (showsLive(currentPage)) await live.show(known);
};

// The Android app, when the page runs in it: a tapped alert opens its page
// here, and About shows the address the app opens
const androidApp = connectAndroidApp({
  onDeepLink: (url) => {
    if (new URL(url, location.href).origin === location.origin) navigate(url);
    else location.assign(url);
  },
}).catch(() => undefined);

void androidApp.then((app) => {
  if (app === undefined) return;

  // The app icon's long-press shortcuts, the same pages the installed web
  // app's manifest gives, at this server's address
  void app.mobile
    .setShortcuts(
      (config.shortcuts ?? []).map(({ name, url: link }) => {
        const url = new URL(link, document.baseURI);
        const page = url.pathname.split("/").pop() ?? "";
        const shortcut = { id: page, label: name, url: url.href };

        return isPage(page) ? { ...shortcut, icon: pageIcons[page] } : shortcut;
      }),
    )
    .catch(() => undefined);
});

// Settings: started on its own, so a source that can't connect can be fixed.
// Its address names the section, and the page follows it
const settings = settingsPage({
  onSaved: reloadCameras,
  install,
  worker: pwa.worker,
  androidApp,
});

void settings.start();

// Each pushed alert's sound, while the page is open
followAlertSounds(settings.plays);

/** Where the browser was sent to pair from, such as an embed, to go back to. */
const pairFromKey = "kestrel:pair-from";

// Pairing: once paired, the app starts again with the server's cookie, so
// every page loads as a paired browser, back where it was sent from
const pair = pairPage({
  deviceName: () =>
    androidApp.then((app) =>
      app === undefined ? undefined : `Kestrel app on ${app.phone}`,
    ),
  onPaired: () => {
    const from = sessionStorage.getItem(pairFromKey);

    sessionStorage.removeItem(pairFromKey);

    location.assign(
      from !== null && new URL(from, location.href).origin === location.origin
        ? from
        : href("live"),
    );
  },
});

// Another version: the server was updated since the browser kept this page.
// Groundwork moves it onto the new release once by itself, and the banner
// says so where that didn't help
const versionBanner = find("gw-banner", "version");

const update = watchVersion({
  app: "kestrel",
  version,
  worker: pwa.worker,
  onStale: () => {
    if (versionBanner !== null) versionBanner.open = true;
  },
});

find("gw-button", "version-reload")?.addEventListener("click", update.reload);

onMismatched(update.mismatched);

onUnpaired(() => {
  unpaired = true;
  forgetCameras();

  if (offline !== null) offline.open = false;

  if (currentPage !== "pair") {
    sessionStorage.setItem(pairFromKey, location.href);
    navigate(href("pair"), { replace: true });
  }
});

/** Today by the sources' clocks, or the browser's where none has given one. */
let today = "";

const timeNow = sourceTime();

/** Shows what needs you and each source, and keeps today from its clock. */
const showSources = async (list: ReadonlyArray<SourceInfo>) => {
  const attention = await fetchAttention();

  showAttention(attention);

  const clocks = await sources.show(list, attention);

  today = isoDay(timeNow(clocks, new Date()));

  recordings.today(today);
  commands.update({ sources: list, today });
};

/**
 * Back on Recordings, from another page or the background: today is read at
 * once rather than at the next check, so it moves on before anything's pressed.
 */
const backToRecordings = async () => {
  const list = await call((api) => api.sources.list()).catch(() => null);

  if (list !== null) await showSources(list);

  recordings.today(today, true);
};

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && currentPage === "recordings") {
    void backToRecordings();
  }
});

// Pages: one shown at a time, from the router's current location, so each
// has an address of its own and back and forward move between them
type Page = Location["name"];

const isPage = Schema.is(
  Schema.Literals([
    "live",
    "embed",
    "recordings",
    "events",
    "sources",
    "activity",
    "whats-new",
    "settings",
    "pair",
    "notFound",
  ]),
);

const pageTitles: Record<Page, string> = {
  live: "Live",
  embed: "Live",
  recordings: "Recordings",
  events: "Events",
  sources: "Sources",
  activity: "Activity",
  "whats-new": "What's new",
  settings: "Settings",
  pair: "Pair this browser",
  notFound: "Page not found",
};

/** Whether a page shows Live: Live itself, or its embed. */
const showsLive = (page: Page | undefined) =>
  page === "live" || page === "embed";

const pages = [...document.querySelectorAll("section.page")];
const navLinks = [...document.querySelectorAll("a.nav-link")];
let currentPage: Page | undefined;

// Each link's icon, before its name
const pageIcons: Record<Page, string> = {
  live: phVideoCamera,
  embed: phVideoCamera,
  recordings: phFilmStrip,
  events: phBellRinging,
  sources: phHardDrives,
  activity: phGauge,
  "whats-new": phBookOpen,
  settings: phGear,
  pair: phGear,
  notFound: phVideoCamera,
};

for (const link of navLinks) {
  const page = link instanceof HTMLElement ? link.dataset.page : undefined;
  const icon = pageIcons[isPage(page) ? page : "notFound"];

  link.prepend(createIcon(icon));
}

const showPage = (location: Location) => {
  const page = location.name;
  const left = currentPage;

  // The Recordings page follows its search, such as a new day, in place,
  // and Live its cameras
  if (location.name === "recordings") recordings.open(location.search);

  if (location.name === "live") live.open(location.search);

  if (location.name === "embed") live.open({ ...location.search, embed: true });

  // Events follows the search by description in the address
  if (location.name === "events") events.open(location.search.q);
  else events.leave();

  // Settings follows its section in the address, asking first when the one
  // shown has edits
  if (location.name === "settings") settings.open(location.search.section);

  commands.update({
    page,
    camera:
      location.name === "live" || location.name === "recordings"
        ? location.search.camera
        : undefined,
  });

  if (page === left) return;

  currentPage = page;

  if (page === "recordings" && left !== undefined) void backToRecordings();

  // The embed is Live alone, with nothing of the app around it
  document.documentElement.toggleAttribute("data-embed", page === "embed");

  // After the old page is captured, so it leaves as it was
  const swap = () => {
    for (const section of pages) {
      if (section instanceof HTMLElement) {
        section.hidden =
          section.dataset.page !== (page === "embed" ? "live" : page);
      }
    }

    if (showsLive(left) && !showsLive(page)) live.stop();

    if (left === "recordings") recordings.pause();

    if (left === "activity") activity.stop();

    if (page === "activity") activity.start();

    if (left === "whats-new") whatsNew.close();

    if (page === "whats-new") whatsNew.open();

    // Arriving at a player, the keyboard controls work straight away
    if (page === "recordings") requestAnimationFrame(recordings.focus);

    if (page === "live") requestAnimationFrame(live.focus);

    if (showsLive(page) && cameras !== undefined) void live.show(cameras);

    if (page === "pair") pair.open();
  };

  // Between the app bar's pages it slides along the line their links take,
  // and to or from any other it fades through
  const order = (name: Page | undefined) =>
    navLinks.findIndex(
      (link) => link instanceof HTMLElement && link.dataset.page === name,
    );

  const from = order(left);
  const to = order(page);

  if (left === undefined) {
    swap();
  } else {
    void withViewTransition(swap, {
      types:
        from === -1 || to === -1
          ? ["kestrel-page"]
          : ["kestrel-page", to > from ? "gw-forward" : "gw-back"],
    });
  }

  for (const link of navLinks) {
    if (link instanceof HTMLElement && link.dataset.page === page) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }

  document.title = `${pageTitles[page]} · Kestrel`;

  // A browser being paired gets on with that before it's offered the app,
  // and an embed is never offered it
  install.hold(page === "pair" || page === "embed");
};

AtomRegistry.make().subscribe(currentLocation, showPage, { immediate: true });

// The app bar folds its links into its menu below `menu-below`. Set that to
// the width the brand, the links and the smallest actions need, so the links
// stay in the bar for as long as they fit beside them
const appBar = document.querySelector("gw-app-bar");
const brand = find("a", "brand");
const brandVersion = find("span", "brand-version");

if (brandVersion !== null) brandVersion.textContent = version;

/** The bar's padding, the gaps between its parts and the links, and the theme picker's button at its smallest. */
const barExtras = 12 * 2 + 12 * 2 + 4 * (navLinks.length - 1) + 40 + 16;

/** The menu button and the gap after it, when it opens Home Assistant's sidebar. */
const sidebarButton = 40 + 12;

/** Each link's padding either side of its text. */
const linkPadding = 12 * 2;

/** Each link's icon and the gap after it. */
const linkIcon = 20 + 6;

const fitNav = () => {
  if (appBar === null || brand === null) return;

  const commandButton = document.querySelector("gw-command-button");

  // The text keeps its width whether the link is in the bar or the menu
  const links = navLinks.reduce(
    (total, link) =>
      total +
      (link.querySelector("span")?.getBoundingClientRect().width ?? 0) +
      linkPadding +
      linkIcon,
    0,
  );

  appBar.menuBelow = Math.ceil(
    brand.getBoundingClientRect().width +
      links +
      barExtras +
      (commandButton?.getBoundingClientRect().width ?? 0) +
      12 +
      (appBar.hasAttribute("data-ha-sidebar") ? sidebarButton : 0),
  );
};

fitNav();

void document.fonts.ready.then(fitNav);

// A theme can change the font, and with it the links' widths
theme.subscribe(() => requestAnimationFrame(fitNav));

const sidebarItem = find("button", "ha-sidebar");

if (appBar !== null && sidebarItem !== null) {
  homeAssistantSidebar(appBar, sidebarItem, fitNav);
}

/** Every source connected, so their cameras are all known. */
const allConnected = (list: ReadonlyArray<SourceInfo>) =>
  list.every((source) => source.connection.connected);

/** The connected sources' ids, to tell when one connects or drops. */
const connectedIds = (list: ReadonlyArray<SourceInfo>) =>
  list
    .flatMap((source) => (source.connection.connected ? [source.id] : []))
    .join(" ");

/**
 * Keeps the health fresh: often while a source is down, else every half
 * minute. A source that connects or drops brings or takes its cameras.
 */
const watchConnection = (connected: string) => {
  const delay = (list: ReadonlyArray<SourceInfo> | null) =>
    list !== null && allConnected(list) ? 30_000 : 5000;

  const check = async (): Promise<void> => {
    const next = await showConnection();

    if (next !== null && connectedIds(next) !== connected) {
      await reloadCameras();
      await events.start(recordedCameras(cameras ?? []), today);

      return watchConnection(connectedIds(next));
    }

    if (next !== null) {
      // Live opened while the server was away
      if (showsLive(currentPage) && live.stuck() && cameras !== undefined) {
        void live.show(cameras);
      }

      await showSources(next);
    }

    setTimeout(() => void check(), delay(next));
  };

  setTimeout(() => void check(), 5000);
};

// Start once the server is reachable, with the cameras of the sources it
// reaches, so one that's down doesn't hold up the rest
const start = async () => {
  const list = await showConnection();

  if (list === null) {
    setTimeout(() => void start(), 5000);

    return;
  }

  // The cameras first, so every page labels them, such as "Ch 3", and a
  // source's problem can go over its cameras
  const known = await loadCameras();
  const recorded = recordedCameras(known);

  cameras = known;
  commands.update({ cameras: known });

  const showRecent = () =>
    call((api) => api.events.recent({ query: {} }))
      .then((recent) => {
        live.showEvents(recent);
        keepEvents(recent);
      })
      .catch(() => undefined);

  // One stream of events for every page, opened before the newest are asked
  // for so none falls between
  listenForEvents(
    (event) => {
      live.showEvent(event);
      events.showEvent(event);
      keepEvents([event]);
    },
    () => {
      void showRecent();
      void events
        .start(recordedCameras(cameras ?? []), today)
        .catch(() => undefined);
    },
  );

  void showRecent();

  // Live doesn't wait on the sources' details, and starts its players again
  // only where the cameras changed since they were kept, or where they never
  // started, as the app was opened before the server could be reached
  await Promise.all([
    showsLive(currentPage) && (live.stuck() || !Equal.equals(known, kept))
      ? live.show(known)
      : undefined,
    showSources(list).then(() => {
      recordings.start(today, recorded);

      return events.start(recorded, today);
    }),
  ]);

  watchConnection(connectedIds(list));
};

// Live starts on the cameras kept from last time, before the server answers
const kept = keptCameras();

if (kept !== undefined) {
  cameras = kept;
  commands.update({ cameras: kept });

  if (showsLive(currentPage)) void live.show(kept);
}

void start();
