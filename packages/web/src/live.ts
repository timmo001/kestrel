/**
 * The Live page: every camera with a signal at once, or a layout's worth at a
 * time (any count from one to one fewer than there are), paged with
 * Previous and Next or picked from the page list, under one set of controls:
 * pause, quality (Automatic, Clear or Fluent, choosing which stream plays),
 * zoom (fit, fill or a step at a time, each camera its own), a still
 * of the picked camera, full screen and keys. Smart tiling sizes the tiles
 * to the window so they fill as much of it as they can; the View menu swaps
 * it for each count's fixed layout. The arrow keys move the pick,
 * on to the next page past the edge. A camera that moves is steered in Move
 * mode, and one with picture settings has its hue, brightness and the rest
 * on sliders in the Picture panel. One with a light has a button to turn it
 * on and off. One with a second view, such as a
 * telephoto lens, plays both,
 * the other small in a corner, and swaps them without reloading either. The
 * picked camera's sound plays where it has a microphone and its sound is on,
 * each camera with its own volume. The layout, tiling, page, picked camera, each
 * camera's view, zoom and sound, the quality and how many cameras there were are kept in
 * this browser, so the placeholders take the cameras' places before they're
 * known. A camera whose source can't be reached says why over its tile, and
 * what a camera sees now, such as motion or a person, shows as chips on it,
 * until it ends or two minutes pass without an end. What a camera is busy
 * with, such as how far along a print is, shows in a label in its picture's
 * corner. The
 * players only run while the page shows, so a hidden page streams nothing,
 * apart from the camera in the picture in picture window, which plays on.
 * The address can show some cameras alone, without moving where Live was
 * left, and an embed can leave out any of the controls, keeping nothing. A
 * player whose frames stop while it should be playing, with the browser
 * drawing the page, is replaced by a new one, waiting longer each time that
 * doesn't help.
 */
import type {
  Camera,
  CameraEvent,
  CameraView,
  LiveStreams,
} from "@timmo001/kestrel-core";
import { go2rtcPath } from "@timmo001/kestrel-server/api";
import { keep, keptAt } from "@timmo001/groundwork-ui/kept.ts";
import { Option, Schema } from "effect";
import { SavedCamera } from "./addresses.ts";
import { serverUrl } from "./api.ts";
import {
  captionButton,
  captionKey,
  eachFrame,
  pictureBox,
  placeCaption,
  showCaptions,
} from "./caption.ts";
import { cameraLabel, fileName } from "./cameras.ts";
import {
  phCamera,
  phHighDefinition,
  phMagnifyingGlassMinus,
  phMagnifyingGlassPlus,
  phPause,
  phPictureInPicture,
  phPlay,
  phQuestionMark,
  phSlidersHorizontal,
  phSubtitles,
} from "./icons.ts";
import {
  on,
  onSwipe,
  shortcutKey,
  transitionName,
  withViewTransition,
} from "@timmo001/groundwork-ui";
import { moveGlide } from "./glide.ts";
import { cameraPager, layoutsFor, type Layout } from "./pager.ts";
import { lightButton } from "./light.ts";
import { pictureSettings, type PictureTile } from "./picture.ts";
import {
  closePip,
  onPipChange,
  openPip,
  pipCamera,
  pipEnabled,
  setPipSound,
} from "./pip.ts";
import { steering, type SteerTile } from "./ptz.ts";
import {
  isQuality,
  nextQuality,
  qualityItems,
  qualityLabel,
  type Quality,
} from "./quality.ts";
import type { LiveFeature } from "./router.ts";
import {
  element,
  eventTones,
  find,
  focusOnPress,
  fullscreenToggle,
  helpToggle,
  isSightKind,
  playerIcons,
  sightKinds,
  type SightKind,
  swipeIgnore,
} from "./shared.ts";
import { cameraStatuses, placeStatus, statusLabel } from "./status.ts";
import {
  applyTiling,
  clearTiling,
  roomIn,
  tilingFor,
  type TilingMode as Tiling,
} from "./tiling.ts";
import { pictureZoom, type PictureView, type ZoomTile } from "./zoom.ts";

/** go2rtc's player element, as far as the page uses it. */
interface LivePlayer extends HTMLElement {
  /** How it plays: MSE over the WebSocket, falling back to HLS. */
  mode: string;
  /** The tracks it asks for. */
  media: string;
  /** The stream's WebSocket URL; setting it connects. */
  src: string;
  /** Closes the stream, without reconnecting. */
  ondisconnect: () => void;
  /** Keeps the stream open while the page is hidden. */
  background: boolean;
}

declare global {
  interface HTMLElementTagNameMap {
    "dvr-live": LivePlayer;
  }
}

/** What the page uses from go2rtc's `video-rtc.js`. */
interface VideoRtcModule {
  readonly VideoRTC: CustomElementConstructor;
}

/**
 * An address under go2rtc, from its root-relative `path`, such as
 * `/go2rtc/api/ws`, kept under the path the page is served from.
 */
const go2rtcUrl = (path: string) => serverUrl(path.replace(/^\//, ""));

/** A go2rtc stream's WebSocket address, which a player plays from, by its name. */
const streamAddress = (name: string) =>
  go2rtcUrl(`${go2rtcPath}api/ws?src=${encodeURIComponent(name)}`).href;

/** A go2rtc stream's picture now as a JPEG, or `undefined` when none comes. */
const mainFrame = async (name: string) => {
  const response = await fetch(
    go2rtcUrl(`${go2rtcPath}api/frame.jpeg?src=${encodeURIComponent(name)}`),
    { signal: AbortSignal.timeout(10_000) },
  ).catch(() => undefined);

  return response?.ok === true
    ? await response.blob().catch(() => undefined)
    : undefined;
};

/**
 * Defines `dvr-live` from go2rtc's own `video-rtc.js`, served beside it, so
 * the player always matches the go2rtc that sends the stream.
 */
const definePlayer = async (path: string) => {
  if (customElements.get("dvr-live") !== undefined) return;

  const url = go2rtcUrl(`${path}video-rtc.js`).href;

  const { VideoRTC }: VideoRtcModule = await import(url);

  if (customElements.get("dvr-live") === undefined) {
    customElements.define("dvr-live", VideoRTC);
  }
};

/** Whether a camera, or one of its views, carries its sound. */
const hasSound = (camera: Camera) =>
  camera.live?.sound === true || camera.views.some((view) => view.live.sound);

/** A player for one of a camera's views, or its only one. */
const livePlayer = (camera: Camera, view: CameraView | undefined) => {
  const player = document.createElement("dvr-live");

  player.mode = "mse,hls";
  // Sound only where the camera sends it: the recorder offers a sound track
  // but sends nothing on it, and a player waiting for that never starts
  player.media =
    (view?.live ?? camera.live)?.sound === true ? "video,audio" : "video";

  if (view !== undefined) player.dataset["view"] = view.key;

  return player;
};

/** The counts with a grid of their own in the styles, such as three's one large and two beside it. */
const styledLayouts = [1, 2, 3, 4, 5, 6, 9, 16];

/** The most cameras a digit key picks at once. */
const keyedLayouts = 9;

/**
 * The grid for `count` cameras at once: its own shape where it has one, else
 * columns and rows as near square as they go.
 */
const gridFor = (count: number) => {
  if (styledLayouts.includes(count)) {
    return { layout: String(count), columns: null, rows: null };
  }

  const columns = Math.ceil(Math.sqrt(count));

  return { layout: "all", columns, rows: Math.ceil(count / columns) };
};

/**
 * Automatic takes the small sub stream past four at once, where there is
 * one, as the main one is more than a small tile shows; Clear takes the main
 * one, and Fluent the sub one wherever there is one. `ratio` is the shape to
 * draw it at when its frames squeeze the picture into another, else `null`.
 */
const streamFor = (live: LiveStreams, count: number, quality: Quality) =>
  live.sub !== null &&
  (quality === "fluent" || (quality === "automatic" && count > 4))
    ? { name: live.sub, ratio: live.subRatio }
    : { name: live.main, ratio: null };

/** What each choice in the Quality menu plays. */
const qualityDescriptions = {
  automatic: "Clear, or Fluent with more than four cameras",
  clear: "Always the full picture",
  fluent: "Lighter picture, easier on a slow connection",
};

/** A frame's size drawn at `ratio`, from its height, or as it is without one. */
const drawnSize = (width: number, height: number, ratio: number | null) => ({
  width: ratio === null ? width : Math.round(height * ratio),
  height,
});

/**
 * How often a camera with only a still picture shows a new one, for one that
 * doesn't send them by itself: each is asked of the camera.
 */
const stillEvery = 5000;

/** How often to look for a still that's due. */
const stillCheck = 500;

/** How long a still has to arrive before it's asked for again. */
const stillWait = 15_000;

/** The narrowest a tile is steered on, in pixels; a smaller one goes alone first. */
const smallTile = 200;

/**
 * How many slow streams, such as a web page's, start at once: more at once
 * only slow each other down, so the first cameras show sooner this way.
 */
const slowStarts = 2;

/** How long a slow stream has to start before the next goes ahead anyway. */
const slowStartWait = 30_000;

/**
 * How long a player goes without drawing a frame before another takes its
 * place, at first and at most, as each that doesn't help waits longer.
 */
const stalledAfter = 10_000;
const longestStall = 60_000;

/** The longest a held frame or the shimmer waits on a video that plays but draws nothing. */
const drawnWait = 2000;

/** The longest break between frames that still counts as them flowing. */
const flowBreak = 3000;

/** The frames a player draws, as the watch for a stalled one sees them. */
interface Drawing {
  /** The stream they're of, or `null` before it connects. */
  stream: string | null;
  /** When it last drew one, or its wait for one began. */
  since: number;
  /** When its frames last began to flow, or `null` before it draws one. */
  flowing: number | null;
  /** Whether a player it took the place of had drawn one of the same stream. */
  drewBefore: boolean;
  /** How long it goes without one before it's replaced. */
  wait: number;
}

/** A camera's still picture now; the time makes each one new to the browser. */
const stillAddress = (camera: Camera) =>
  serverUrl(`api/cameras/${camera.id}/still?at=${Date.now()}`).href;

/** The size of what a still is saved from. */
const sizeOf = (
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
) => {
  if (source instanceof HTMLVideoElement) {
    return { width: source.videoWidth, height: source.videoHeight };
  }

  if (source instanceof HTMLImageElement) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }

  return { width: source.width, height: source.height };
};

const storageKey = "kestrel.live";

const decodeSavedCamera = Schema.decodeUnknownOption(SavedCamera);

/** Each camera's zoom as kept, by its id. */
const KeptViews = Schema.Record(
  Schema.String,
  Schema.Struct({
    level: Schema.Union([
      Schema.Number.check(Schema.isGreaterThanOrEqualTo(1)),
      Schema.Literal("fill"),
    ]),
    x: Schema.Number,
    y: Schema.Number,
  }),
);

const decodeKeptViews = Schema.decodeUnknownOption(KeptViews);

/** Each camera's view picked, such as `telephoto`, by its id. */
const decodeKeptLenses = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.String),
);

/** Each camera's sound, by its id: whether it's on and how loud, from 0 to 100. */
const KeptSounds = Schema.Record(
  Schema.String,
  Schema.Struct({
    on: Schema.Boolean,
    volume: Schema.Number.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(100),
    ),
  }),
);

const decodeKeptSounds = Schema.decodeUnknownOption(KeptSounds);

/** A camera's sound until it's changed: off, at full volume. */
const quiet = { on: false, volume: 100 };

/** What's kept, each part checked, since anyone can edit it. */
const kept = () => {
  const values = keptAt(storageKey);
  const layout = Number(values?.["layout"]);
  const page = Number(values?.["page"]);
  const count = Number(values?.["count"]);

  /** All until a paged one's picked, so every camera shows at first. */
  const keptLayout: Layout =
    Number.isInteger(layout) && layout >= 1 ? layout : "all";

  /** Smart until fixed layouts are picked. */
  const keptTiling: Tiling = values?.["tiling"] === "fixed" ? "fixed" : "smart";

  return {
    layout: keptLayout,
    tiling: keptTiling,
    quality: isQuality(values?.["quality"]) ? values["quality"] : "automatic",
    page: Number.isInteger(page) && page >= 0 ? page : 0,
    /** How many cameras there were last time, for the placeholders' shape. */
    count: Number.isInteger(count) && count > 0 ? count : 4,
    // Kept before camera ids, the recorder's channel by number
    picked: Option.getOrUndefined(decodeSavedCamera(values?.["picked"])),
    /** Each camera's zoom and where it was moved to, in tiles of several. */
    views: Option.getOrElse(decodeKeptViews(values?.["views"]), () => ({})),
    /** The same, with one camera at a time. */
    singleViews: Option.getOrElse(
      decodeKeptViews(values?.["singleViews"]),
      () => ({}),
    ),
    /** Each camera's view picked, for a camera with more than one. */
    lenses: Option.getOrElse(decodeKeptLenses(values?.["lenses"]), () => ({})),
    /** Each camera's sound, for a camera with a microphone. */
    sounds: Option.getOrElse(decodeKeptSounds(values?.["sounds"]), () => ({})),
    /** Whether the cameras' labels show over them; hidden by default. */
    captions: values?.["captions"] === true,
  };
};

/**
 * A camera on the page: its tile, its player or still picture, and held
 * frame. A camera with two views, such as a TrackMix's lenses, plays both
 * at once, the other small in a corner, and they swap places.
 */
interface Tile {
  readonly stream: Camera;
  readonly figure: HTMLElement;
  /** Its player for the view it shows, for a camera that plays live. */
  player: LivePlayer | null;
  /** Its other view's player, small in a corner. */
  inset: LivePlayer | null;
  /** Its picture, for a camera with only a still one. */
  readonly picture: HTMLImageElement | null;
  /** When its still picture was last asked for, by `performance.now()`. */
  stillAsked: number;
  readonly hold: HTMLCanvasElement;
  /** A chip for each thing it sees now, such as motion. */
  readonly sights: HTMLElement;
  /** What it's busy with, for a camera that says. */
  readonly status: HTMLElement | null;
}

/** How long a start shows without its end, so a missed end doesn't leave it for good. */
const sightFor = 2 * 60 * 1000;

/** The local time as a file name's part, such as `2026-11-12T10-30-05`. */
const fileTime = () => {
  const now = new Date();

  const pad = (part: number) => String(part).padStart(2, "0");

  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
};

/** What Live shows, from its address or an embed's. */
export interface LiveOptions {
  /** The cameras to show alone, in this order, else every camera. */
  readonly cameras?: ReadonlyArray<Camera["id"]> | undefined;
  /** The camera picked among them, or alone without `cameras`. */
  readonly camera?: Camera["id"] | undefined;
  /** The parts left out, such as the controls or the zoom. */
  readonly hide?: ReadonlyArray<LiveFeature> | undefined;
  /** Shown on its own, such as in an iframe: nothing done in it is kept. */
  readonly embed?: boolean;
}

export interface LivePage {
  /** Shows the cameras and parts an address asks for, as it changes. */
  readonly open: (options: LiveOptions) => void;
  /** Shows the cameras that play live and have a signal, once the page is the one shown. */
  readonly show: (cameras: ReadonlyArray<Camera>) => Promise<void>;
  /** Whether the last `show` couldn't load the player, as with no server to reach, so it's worth another. */
  readonly stuck: () => boolean;
  /** Shows why a source's cameras can't be seen over their tiles, by source id; those left out are cleared. */
  readonly showProblems: (
    problems: ReadonlyMap<Camera["source"], string>,
  ) => void;
  /** Takes the players off the page, which closes their streams. */
  readonly stop: () => void;
  /** Gives the cameras the focus, so the keyboard controls work at once. */
  readonly focus: () => void;
  /** Shows what a camera sees as it starts, and takes it off as it ends. */
  readonly showEvent: (event: CameraEvent) => void;
  /** Shows what the cameras see now, from the newest events, newest first. */
  readonly showEvents: (recent: ReadonlyArray<CameraEvent>) => void;
}

/** The Live page, wired to its elements. */
export const livePage = (): LivePage => {
  const stage = find("div", "live-stage");
  const grid = find("div", "live-grid");
  const playButton = find("gw-button", "live-play");
  const zoomOutButton = find("gw-button", "live-zoom-out");
  const zoomFitButton = find("gw-button", "live-zoom-fit");
  const zoomInButton = find("gw-button", "live-zoom-in");
  const fitToggle = find("gw-segmented", "live-fit");
  const captureButton = find("gw-button", "live-capture");
  const captionsButton = find("gw-button", "live-captions");
  const pipButton = find("gw-button", "live-pip");
  const pictureButton = find("gw-button", "live-picture");
  const qualityMenu = find("gw-menu-button", "live-quality");
  const soundDivider = find("gw-divider", "live-sound-divider");
  const volume = find("gw-volume", "live-volume");
  const helpButton = find("gw-button", "live-help");
  const fullscreenButton = find("gw-button", "live-fullscreen");
  const shortcutsPopover = find("gw-popover", "live-shortcuts");
  const controlBar = stage?.querySelector(":scope > .player-controls") ?? null;
  const pagerRow = find("gw-row", "live-pager");
  const zoomPill = stage?.querySelector(".zoom-pill") ?? null;
  const zoomDivider = zoomPill?.nextElementSibling ?? null;
  const section = stage?.closest("section");

  /** The parts left out, from the address. */
  let off: ReadonlySet<LiveFeature> = new Set();

  const has = (feature: LiveFeature) => !off.has(feature);

  /** Whether it's an embed, which keeps nothing in this browser. */
  let embedded = false;

  /** The cameras the address shows alone, in its order, else every camera. */
  let only: ReadonlyArray<Camera["id"]> | undefined;

  /** The last options opened, so the same address doesn't start again. */
  let opened = "";

  const saved = kept();

  /** Keeps a change for next time, except in an embed. */
  const remember = (part: Parameters<typeof keep>[1]) => {
    if (!embedded) keep(storageKey, part);
  };

  let layout: Layout = saved.layout;
  let tiling: Tiling = saved.tiling;
  let quality: Quality = saved.quality;
  let page = saved.page;
  // Several cameras start with none picked, so none is marked out
  let picked = saved.layout === 1 ? saved.picked : undefined;
  /** Where to go back to from one camera alone, by Enter or a double click. */
  let solo: { readonly layout: Layout; readonly page: number } | undefined;

  /** Whether the cameras' labels show over them; kept in this browser. */
  let captionsShown = saved.captions;

  /** Set below: puts each camera's name clear of its picture, once a frame. */
  let placeCaptions: () => void = () => undefined;

  /** Applies the current label visibility to the stage and toolbar button. */
  const syncCaptions = () => {
    if (stage !== null) showCaptions(stage, captionsShown);

    if (captionsButton !== null) captionsButton.pressed = captionsShown;
  };

  /** Shows every camera's label, or hides them all. */
  const toggleCaptions = () => {
    if (streams.length === 0) return;

    captionsShown = !captionsShown;
    remember({ captions: captionsShown });
    syncCaptions();
    placeCaptions();
  };

  /** Where Live was before the address showed some cameras alone, to go back to. */
  let before:
    | {
        readonly layout: Layout;
        readonly page: number;
        readonly picked: Camera["id"] | undefined;
      }
    | undefined;

  let paused = false;
  /** Every camera that shows, with a picture or a still. */
  let all: ReadonlyArray<Camera> = [];
  /** The cameras the page shows: every one, or those the address asks for. */
  let streams: ReadonlyArray<Camera> = [];
  let tiles: ReadonlyArray<Tile> = [];
  /** Why each source's cameras can't be seen, by source id. */
  let problems: ReadonlyMap<Camera["source"], string> = new Map();
  /** Whether the cameras are known, rather than guessed from last time. */
  let loaded = false;
  /** Whether the player failed to load the last time the cameras were shown. */
  let stuck = false;

  /** Each camera's sound, by camera id, kept from last time. */
  const sounds = new Map<string, { on: boolean; volume: number }>(
    Object.entries(saved.sounds),
  );

  /** What each camera sees now, by camera id: each kind, and when it goes without an end. */
  const seeing = new Map<Camera["id"], Map<SightKind, number>>();

  /** Puts a chip on a tile for each thing its camera sees now, unless the address leaves them out. */
  const showSights = (tile: Tile) => {
    const kinds = seeing.get(tile.stream.id);
    const now = Date.now();

    for (const [kind, until] of kinds ?? []) {
      if (until <= now) kinds?.delete(kind);
    }

    const shownKinds = has("events")
      ? sightKinds.filter((kind) => kinds?.has(kind) === true)
      : [];

    tile.sights.replaceChildren(
      ...shownKinds.map((kind) => {
        const chip = element("gw-chip", kind);

        chip.setAttribute("tone", eventTones[kind]);
        chip.setAttribute("size", "small");

        return chip;
      }),
    );
  };

  /** Shows what a camera sees from an event received at `at`. */
  const showSight = (event: CameraEvent, at: number) => {
    const { camera, kind } = event;

    if (camera === null || !isSightKind(kind)) return;

    const kinds = seeing.get(camera) ?? new Map<SightKind, number>();

    seeing.set(camera, kinds);

    if (event.active === false) {
      kinds.delete(kind);
    } else {
      kinds.set(kind, at + sightFor);

      // Off again if no end comes
      setTimeout(
        () => {
          const shown = tiles.find((tile) => tile.stream.id === camera);

          if (shown !== undefined) showSights(shown);
        },
        at + sightFor - Date.now(),
      );
    }

    const tile = tiles.find((each) => each.stream.id === camera);

    if (tile !== undefined) showSights(tile);
  };

  /**
   * Whether the browser held the sound back, as it does until the page has
   * had a click or a key; the next one lets it play.
   */
  let soundHeld = false;

  /** Set below: shows each picture at its zoom, and the controls to match. */
  let showZoom: () => void = () => undefined;

  /** Each camera's zoom from a views kept, by camera id. */
  const viewsFrom = (kept: typeof saved.views) =>
    new Map<string, PictureView>(
      Object.entries(kept).map(([id, view]) => [
        id,
        { level: view.level, pan: { x: view.x, y: view.y } },
      ]),
    );

  /**
   * Each camera's zoom, kept from last time: one set for the tiles of
   * several at once, another for one camera at a time, so a camera zoomed
   * in its tile can still show whole on its own.
   */
  const views = {
    tiles: viewsFrom(saved.views),
    single: viewsFrom(saved.singleViews),
  };

  /** Each camera whole, for an address that leaves zoom out. */
  const wholeViews = new Map<string, PictureView>();

  /** The zooms the page shows now, by how many cameras it shows at once. */
  const viewsNow = () => (size() === 1 ? views.single : views.tiles);

  /** Each camera's zoom that isn't its whole picture, to keep. */
  const keptOf = (shown: ReadonlyMap<string, PictureView>) =>
    Object.fromEntries(
      [...shown].flatMap(([id, view]) =>
        view.level === 1 && view.pan.x === 0 && view.pan.y === 0
          ? []
          : [[id, { level: view.level, x: view.pan.x, y: view.pan.y }]],
      ),
    );

  const keepViews = () =>
    remember({
      views: keptOf(views.tiles),
      singleViews: keptOf(views.single),
    });

  /** Each camera's view picked, by camera id, kept from last time. */
  const lenses = new Map<string, string>(Object.entries(saved.lenses));

  /** The view a camera shows, for one with more than one: the one picked, else its main one. */
  const viewOf = (camera: Camera): CameraView | undefined =>
    camera.views.find((view) => view.key === lenses.get(camera.id)) ??
    camera.views[0];

  /** The streams a camera plays now, from the view it shows. */
  const liveOf = (camera: Camera) => viewOf(camera)?.live ?? camera.live;

  /** The stream a camera plays in the quality picked. */
  const streamNow = (live: LiveStreams) => streamFor(live, size(), quality);

  /** The shape to draw a tile's video at, for a squeezed sub stream; else `null`. */
  const ratioOf = (tile: Tile) => {
    const live = liveOf(tile.stream);

    return live === null ? null : streamNow(live).ratio;
  };

  /** A squeezed stream's player takes the picture's own shape. */
  const squeezeTile = (tile: Tile) => {
    const ratio = ratioOf(tile);

    tile.figure.toggleAttribute("data-squeezed", ratio !== null);

    if (ratio === null) tile.figure.style.removeProperty("--tile-ratio");
    else tile.figure.style.setProperty("--tile-ratio", String(ratio));
  };

  const shown = () => section?.hidden === false;

  /**
   * How many cameras there are, or until they're known, how many the
   * address asks for or there were last time.
   */
  const count = () => (loaded ? streams.length : (only?.length ?? saved.count));

  /** How many cameras a page shows. */
  const size = () => (layout === "all" ? Math.max(count(), 1) : layout);

  const pages = () => Math.max(1, Math.ceil(count() / size()));

  /**
   * Lays the grid out for the cameras in it. Smart tiling sizes them to the
   * space around the grid, every camera on the page filling as much of it
   * as they can; fixed layouts keep the page's own shape, however many are
   * on it. An embed's one camera takes all the room there is, its picture
   * fitted whole in it, rather than a 16:9 tile that boxes in a picture of
   * another shape.
   */
  const arrangeGrid = (target: HTMLElement) => {
    const whole = embedded && target.childElementCount <= 1;

    // Never a phone's stack of fixed layouts, for one camera on its own
    stage?.setAttribute("data-tiling", whole ? "smart" : tiling);
    fitFree();
    arrangeIn(target, whole);
    fitToGrid(target);
  };

  const fitProperties = [
    "--live-fit-width",
    "--live-fit-height",
    "--live-dock-size",
  ] as const;

  /** The cameras back to all the room the camera panel leaves them. */
  const fitFree = () => {
    for (const name of fitProperties) stage?.style.removeProperty(name);
  };

  /**
   * With the camera panel showing, the cameras keep only the room their
   * pictures fill, and the panel takes the rest, rather than black bands
   * around the pictures. Measured with the panel at its smallest.
   */
  const fitToGrid = (target: HTMLElement) => {
    const area = target.parentElement;

    if (
      stage === null ||
      area === null ||
      stage.querySelector(":scope > .live-steer-dock") === null
    ) {
      return;
    }

    const box = target.getBoundingClientRect();

    if (box.width === 0 || box.height === 0) return;

    const style = getComputedStyle(area);

    const width =
      box.width +
      parseFloat(style.paddingLeft) +
      parseFloat(style.paddingRight);

    const height =
      box.height +
      parseFloat(style.paddingTop) +
      parseFloat(style.paddingBottom);

    stage.style.setProperty("--live-fit-width", `${Math.ceil(width)}px`);
    stage.style.setProperty("--live-fit-height", `${Math.ceil(height)}px`);
    stage.style.setProperty("--live-dock-size", "minmax(min-content, 1fr)");
  };

  const arrangeIn = (target: HTMLElement, whole: boolean) => {
    const smart = tiling === "smart" && !whole;

    const arrangement = whole
      ? { layout: "whole", columns: null, rows: null }
      : smart
        ? undefined
        : gridFor(size());

    target.dataset.layout = arrangement?.layout ?? "smart";

    const columns = arrangement?.columns ?? null;
    const rows = arrangement?.rows ?? null;

    const ratio =
      columns === null || rows === null
        ? null
        : `calc(${columns * 16} / ${rows * 9})`;

    for (const [name, value] of [
      ["--live-columns", columns],
      ["--live-rows", rows],
      ["--live-ratio", ratio],
    ] as const) {
      if (value === null) target.style.removeProperty(name);
      else target.style.setProperty(name, String(value));
    }

    if (!smart) {
      clearTiling(target);

      return;
    }

    const area = target.parentElement;

    // Hidden, the space measures nothing, so the last tiling stays until
    // it shows again
    const tiled =
      area === null
        ? undefined
        : tilingFor(Math.max(target.childElementCount, 1), ...roomIn(area));

    if (tiled !== undefined) applyTiling(target, tiled);
  };

  /**
   * Shimmering tiles in the shape the cameras will take, from how many there
   * were last time, so nothing moves when they arrive.
   */
  const placeholders = () => {
    if (grid === null) return;

    page = Math.min(page, pages() - 1);
    grid.setAttribute("aria-busy", "true");

    const onPage = Math.max(1, Math.min(size(), count() - page * size()));

    grid.replaceChildren(
      ...Array.from({ length: onPage }, () => {
        const tile = element("div");

        tile.className = "live-tile";
        tile.dataset.loading = "";

        return tile;
      }),
    );

    arrangeGrid(grid);
  };

  // Pause and Play lead, as on the Recordings page
  const setIcon = playerIcons(playButton);

  setIcon(zoomOutButton, phMagnifyingGlassMinus, "Zoom out (−)");
  setIcon(zoomInButton, phMagnifyingGlassPlus, "Zoom in (+)");
  setIcon(captureButton, phCamera, "Save a still (S)");
  setIcon(pipButton, phPictureInPicture, "Picture in picture (I)");
  setIcon(pictureButton, phSlidersHorizontal, "Picture settings (P)");
  setIcon(captionsButton, phSubtitles, "Camera labels (D)");
  setIcon(helpButton, phQuestionMark, "Help (?)");
  zoomOutButton?.setAttribute("aria-keyshortcuts", "-");
  zoomFitButton?.setAttribute("aria-keyshortcuts", "0");
  zoomInButton?.setAttribute("aria-keyshortcuts", "+");
  captureButton?.setAttribute("aria-keyshortcuts", "s");
  captionsButton?.setAttribute("aria-keyshortcuts", captionKey);
  pipButton?.setAttribute("aria-keyshortcuts", "i");
  pipButton?.toggleAttribute("toggle", true);
  pictureButton?.setAttribute("aria-keyshortcuts", "p");
  pictureButton?.toggleAttribute("toggle", true);
  volume?.setAttribute("aria-keyshortcuts", "u Shift+ArrowUp Shift+ArrowDown");
  helpButton?.setAttribute("aria-keyshortcuts", "?");
  fullscreenButton?.setAttribute("aria-keyshortcuts", "f");
  playButton?.setAttribute("aria-keyshortcuts", "Space k");

  // Cameras the address shows alone don't move where Live was left
  const keepPlace = () => {
    if (only === undefined) {
      remember({ layout, page, picked: picked ?? null });
    }
  };

  /** The picked camera's tile, as steering sees it, for a camera that moves. */
  const steerTile = (): SteerTile | undefined => {
    const tile = tiles.find((shownTile) => shownTile.stream.id === picked);
    const controls = tile?.stream.controls.ptz ?? null;

    if (tile === undefined || controls === null || !has("move")) {
      return undefined;
    }

    return {
      id: tile.stream.id,
      figure: tile.figure,
      controls,
      lensZoom: viewOf(tile.stream)?.zoom ?? true,
    };
  };

  /** The picked camera, for one with picture settings. */
  const pictureTile = (): PictureTile | undefined => {
    const tile = tiles.find((shownTile) => shownTile.stream.id === picked);
    const controls = tile?.stream.controls.picture ?? null;

    return tile === undefined || controls === null || !has("picture")
      ? undefined
      : { id: tile.stream.id, controls };
  };

  /** Picture settings, shown where any camera has them and pressed while open. */
  const showPicture = () => {
    if (pictureButton === null) return;

    pictureButton.hidden =
      !has("picture") ||
      !streams.some((stream) => stream.controls.picture !== null);
    pictureButton.disabled = pictureTile() === undefined;
    pictureButton.pressed = picture.open();
  };

  /** The picked camera's tile, for a camera with sound, unless sound's left out. */
  const soundTile = () =>
    has("sound")
      ? tiles.find((tile) => tile.stream.id === picked && hasSound(tile.stream))
      : undefined;

  /** A camera's sound, as kept, or off at full volume, its volume in the slider's 5% steps. */
  const soundOf = (camera: Camera) => {
    const sound = sounds.get(camera.id) ?? quiet;

    return { ...sound, volume: Math.round(sound.volume / 5) * 5 };
  };

  const setSound = (camera: Camera, sound: { on: boolean; volume: number }) => {
    sounds.set(camera.id, sound);
    remember({ sounds: Object.fromEntries(sounds) });
    setPipSound(camera.id, sound);
    showSound();
  };

  /**
   * Plays the picked camera's sound alone, where it's on, from the view it
   * shows big, at its own volume, and keeps every other player quiet, and
   * its own too while the picture in picture window plays it. Sound and its
   * volume show where any camera has sound.
   */
  const showSound = () => {
    const tile = soundTile();
    const sound = tile === undefined ? quiet : soundOf(tile.stream);
    const heard = sound.on && !soundHeld ? tile : undefined;

    for (const each of tiles) {
      for (const player of [each.player, each.inset]) {
        const video = player?.querySelector("video") ?? null;

        if (video === null) continue;

        video.volume = soundOf(each.stream).volume / 100;
        video.muted =
          each !== heard ||
          player !== each.player ||
          pipCamera() === each.stream.id;
      }
    }

    const any = has("sound") && streams.some(hasSound);

    if (soundDivider !== null) soundDivider.hidden = !any;

    // Sound the browser holds back shows muted, so a press plays it
    if (volume !== null) {
      // Measured while hidden, it thinks it has no room; asking it to decide
      // again once shown sets it inline where it fits
      if (volume.hidden && any) {
        volume.mode = "inline";
        volume.mode = "auto";
      }

      volume.hidden = !any;
      volume.disabled = tile === undefined;
      volume.muted = !sound.on || soundHeld;
      volume.value = sound.volume;
    }
  };

  const toggleSound = () => {
    const tile = soundTile();

    if (tile === undefined) return;

    const sound = soundOf(tile.stream);

    // Sound that's on but held back by the browser plays, rather than going off
    if (soundHeld && sound.on) {
      soundHeld = false;
      showSound();

      return;
    }

    // Turned on at 0, it comes back at half, as the volume control's own press does
    setSound(
      tile.stream,
      sound.on && sound.volume > 0
        ? { ...sound, on: false }
        : { on: true, volume: sound.volume > 0 ? sound.volume : 50 },
    );
  };

  /**
   * The picked camera's volume one of the slider's steps up or down. Up turns
   * the sound on where it's off; down leaves it off.
   */
  const stepVolume = (step: -1 | 1) => {
    const tile = soundTile();

    if (tile === undefined) return;

    const sound = soundOf(tile.stream);

    if (step === 1) soundHeld = false;

    setSound(tile.stream, {
      on: sound.on || step === 1,
      volume: Math.min(Math.max(sound.volume + step * 5, 0), 100),
    });
  };

  // Sound held back until the page had a click or a key plays after the
  // next, once the Sound button has seen it
  const release = () => {
    if (!soundHeld) return;

    soundHeld = false;
    showSound();
  };

  document.addEventListener("click", release);
  document.addEventListener("keyup", release);

  /** Whether Move mode went to the camera alone, to go back after. */
  let movedSolo = false;

  const steer = steering({
    area: grid,
    host: stage,
    before: stage?.querySelector(".player-controls") ?? null,
    picked: steerTile,
    onChange: () => {
      // Moving off the camera, such as to the next, keeps where that went
      if (!steer.on()) movedSolo = false;

      if (grid !== null) arrangeGrid(grid);

      showZoom();
    },
    onToggle: () => toggleMove(),
  });

  const glide = moveGlide({ stage, grid });

  /**
   * Move mode on the picked camera, where it moves, or off, its panel coming
   * and going as the cameras make room. A camera too small to steer goes
   * alone first, and back to the others after.
   */
  const toggleMove = () => {
    const tile = steerTile();

    if (!steer.on() && tile === undefined) return;

    // Its width in the layout, not part way through a glide
    const alone =
      !steer.on() &&
      solo === undefined &&
      (tile?.figure.offsetWidth ?? 0) < smallTile;

    const back = steer.on() && movedSolo;

    const pickedTile = () => tiles.find((each) => each.stream.id === picked);

    /** Draws the cameras again, the picked one's last frame held until it plays. */
    const redraw = () => {
      const old = pickedTile();
      const player = old?.player ?? null;

      const frame =
        old === undefined || player === null
          ? undefined
          : (held.get(player) ?? frameOf(old, player));

      render();

      const drawn = pickedTile();
      const next = drawn?.player ?? null;

      if (frame === undefined || drawn === undefined || next === null) return;

      held.set(next, frame);
      showHeld(drawn);
    };

    glide.run(() => {
      if (alone && startSolo()) redraw();

      steer.toggle();
      movedSolo = alone;

      if (back) {
        endSolo();
        redraw();
      }
    });
  };

  const picture = pictureSettings({
    button: pictureButton,
    picked: pictureTile,
    onChange: showPicture,
  });

  const light = lightButton({
    button: find("gw-button", "live-light"),
    cameras: () =>
      has("light")
        ? streams.flatMap((stream) => (stream.controls.light ? stream.id : []))
        : [],
    picked: () => picked,
    watching: shown,
  });

  const statuses = cameraStatuses({
    cameras: () =>
      tiles.flatMap((tile) => (tile.status === null ? [] : tile.stream.id)),
    watching: shown,
    onChange: (camera) => {
      const label = tiles.find((tile) => tile.stream.id === camera)?.status;

      if (label !== undefined && label !== null) statuses.paint(label, camera);
    },
  });

  if (volume !== null) {
    /** Keeps the picked camera's sound as the control has it now. */
    const takeSound = () => {
      const tile = soundTile();

      if (tile === undefined) return;

      if (!volume.muted) soundHeld = false;

      setSound(tile.stream, { on: !volume.muted, volume: volume.value });
    };

    on(volume, "mute", takeSound);
    on(volume, "input", takeSound);
  }

  /** The controls for the cameras there are, and whether they're paused. */
  const showControls = () => {
    pager.show({
      cameras: count(),
      layout,
      tiling,
      page,
      pages: Array.from({ length: pages() }, (_, index) =>
        streams
          .slice(index * size(), index * size() + size())
          .map((stream) => cameraLabel(stream.id)),
      ),
    });

    setIcon(
      playButton,
      paused ? phPlay : phPause,
      paused ? "Play (K)" : "Pause (K)",
    );

    if (playButton !== null) playButton.disabled = streams.length === 0;

    if (captionsButton !== null) captionsButton.disabled = streams.length === 0;

    if (captureButton !== null) captureButton.disabled = tiles.length === 0;

    showPip();
  };

  const showPicked = () => {
    for (const tile of tiles) {
      const isPicked = tile.stream.id === picked;

      tile.figure.toggleAttribute("data-picked", isPicked);

      if (isPicked) tile.figure.setAttribute("aria-current", "true");
      else tile.figure.removeAttribute("aria-current");
    }

    // Move mode follows the camera, and ends once another's picked
    steer.show();
    picture.show();
    showPicture();
    light.show();
    showQuality();
    showPip();
    showZoom();
    showSound();
  };

  /** Picks a camera on the page, which the zoom keys and buttons act on. */
  const pick = (id: Camera["id"]) => {
    picked = id;
    keepPlace();
    showPicked();
  };

  /** Clears the pick among several cameras, so none is marked out. */
  const unpick = () => {
    if (size() === 1 || picked === undefined) return;

    picked = undefined;
    keepPlace();
    showPicked();
  };

  const connect = (tile: Tile) => {
    if (tile.picture !== null) {
      tile.stillAsked = performance.now();
      tile.picture.src = stillAddress(tile.stream);

      return;
    }

    for (const player of [tile.player, tile.inset]) {
      if (player !== null) startInTurn(tile, player);
    }

    startWaiting();
  };

  /** Connects a player, or queues it for `startWaiting` where it's slow to start. */
  const startInTurn = (tile: Tile, player: LivePlayer) => {
    if (liveOfPlayer(tile, player)?.slowStart === true) {
      waiting.push({ tile, player });
    } else {
      connectPlayer(tile, player);
    }
  };

  /** Slow players still to start, in the cameras' order. */
  let waiting: Array<{ readonly tile: Tile; readonly player: LivePlayer }> = [];

  /** Slow players started that haven't played yet, each with its start. */
  const starting = new Map<LivePlayer, object>();

  /** Starts slow players while fewer than `slowStarts` are still starting. */
  const startWaiting = () => {
    while (starting.size < slowStarts) {
      const next = waiting.shift();

      if (next === undefined) return;

      // Gone with a new page or layout
      if (!next.player.isConnected) continue;

      const { player } = next;
      const start = {};

      // Only this start's end counts, not one from before a pause
      const started = () => {
        if (starting.get(player) !== start) return;

        starting.delete(player);
        startWaiting();
      };

      starting.set(player, start);
      player.addEventListener("playing", started, {
        capture: true,
        once: true,
      });
      setTimeout(started, slowStartWait);
      connectPlayer(next.tile, player);
    }
  };

  /** Drops the slow players still to start or starting, as the page changes or pauses. */
  const stopWaiting = () => {
    waiting = [];
    starting.clear();
  };

  /** The streams one of a tile's players plays, from its view. */
  const liveOfPlayer = (tile: Tile, player: LivePlayer) =>
    tile.stream.views.find((view) => view.key === player.dataset["view"])
      ?.live ?? tile.stream.live;

  const connectPlayer = (tile: Tile, player: LivePlayer) => {
    const live = liveOfPlayer(tile, player);

    if (live === null) return;

    const load = {};

    loads.set(player, load);
    player.toggleAttribute("data-loading", true);

    // Once it plays and is drawn, its shimmer and its held frame go. Media
    // events don't bubble, so the player listens as they pass down
    player.addEventListener(
      "playing",
      () => {
        const frame = held.get(player);

        // Started again since, only the new start ends its shimmer
        const loaded = () => {
          if (loads.get(player) === load) endLoading(tile, player);
        };

        // A held frame covers the big one until it's drawn, so its video fades
        // in under that
        if (frame !== undefined && player === tile.player) loaded();
        else whenDrawn(player, loaded);

        if (frame !== undefined) dropHeldOnceDrawn(tile, player, frame);
        else if (player === tile.player) {
          tile.hold.removeAttribute("data-shown");
        }
      },
      { capture: true, once: true },
    );

    const { name } = streamNow(live);
    const drawing = drawings.get(player);

    // What another stream drew says nothing of this one, which the browser
    // may not be able to play
    if (drawing !== undefined && drawing.stream !== name) {
      drawing.stream = name;
      drawing.flowing = null;
      drawing.drewBefore = false;
      drawing.wait = stalledAfter;
    }

    player.dataset["stream"] = name;
    player.src = streamAddress(name);
  };

  /** Each player still loading, with the start it's loading from. */
  const loads = new WeakMap<LivePlayer, object>();

  /** Ends a player's shimmer, and the tile's while it's the one shown. */
  const endLoading = (tile: Tile, player: LivePlayer) => {
    loads.delete(player);
    player.removeAttribute("data-loading");

    if (player === tile.player) delete tile.figure.dataset.loading;
  };

  /** Each player's last frame from before a pause, by player. */
  const held = new WeakMap<LivePlayer, HTMLCanvasElement>();

  /** A player's frame now, at its picture's own shape, or `undefined` before it has one. */
  const frameOf = (tile: Tile, player: LivePlayer) => {
    const video = player.querySelector("video");
    const live = liveOfPlayer(tile, player);

    // Sound can play on with no picture, such as one the browser can't decode
    if (video === null || video.readyState < 2 || video.videoWidth === 0) {
      return undefined;
    }

    const canvas = element("canvas");

    const { width, height } = drawnSize(
      video.videoWidth,
      video.videoHeight,
      live === null ? null : streamNow(live).ratio,
    );

    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(video, 0, 0, width, height);

    return canvas;
  };

  /** Shows the frame held for the view the tile shows, if there's one. */
  const showHeld = (tile: Tile) => {
    const frame = tile.player === null ? undefined : held.get(tile.player);

    if (frame === undefined) {
      tile.hold.removeAttribute("data-shown");

      return;
    }

    tile.hold.width = frame.width;
    tile.hold.height = frame.height;
    tile.hold.getContext("2d")?.drawImage(frame, 0, 0);
    tile.hold.toggleAttribute("data-shown", true);
  };

  /**
   * Calls `then` once a playing player's video is on the screen, or after
   * `drawnWait` where it never draws. A video plays before it draws, and
   * Android shows it black until then. `then` can be called twice, and after
   * a pause, so it checks it's still wanted.
   */
  const whenDrawn = (player: LivePlayer, then: () => void) => {
    const video = player.querySelector("video");

    // Only its sound plays, so there's no picture to wait for
    if (video === null || video.videoWidth === 0) {
      then();

      return;
    }

    // The browser calls as it picks a frame, before that's on the screen. By
    // the next one, the first has had a camera frame's time to get there
    video.requestVideoFrameCallback(() => {
      video.requestVideoFrameCallback(then);
    });
    setTimeout(then, drawnWait);
  };

  /** Takes a playing player's held frame away once its video is drawn. */
  const dropHeldOnceDrawn = (
    tile: Tile,
    player: LivePlayer,
    frame: HTMLCanvasElement,
  ) => {
    whenDrawn(player, () => {
      // Paused again, or held anew, its frame is still wanted
      if (paused || held.get(player) !== frame) return;

      held.delete(player);
      // The view shown may be another by now, with a frame of its own held
      showHeld(tile);
    });
  };

  /**
   * The view shown big, and the other small in the corner, named for what
   * a click on it does. The zoom only moves the big one.
   */
  const placeViews = (tile: Tile) => {
    if (tile.player !== null) {
      tile.player.classList.remove("live-inset");
      tile.player.removeAttribute("role");
      tile.player.removeAttribute("tabindex");
      tile.player.removeAttribute("aria-label");
      tile.player.removeAttribute("title");
      tile.figure.prepend(tile.player);
    }

    if (tile.inset !== null) {
      const view = tile.stream.views.find(
        (each) => each.key === tile.inset?.dataset["view"],
      );

      const name = view?.name ?? "the other view";

      tile.inset.classList.add("live-inset");
      tile.inset.dataset["name"] = name;
      tile.inset.setAttribute("role", "button");
      tile.inset.setAttribute("tabindex", "0");
      tile.inset.setAttribute("aria-label", `Show ${name}`);
      tile.inset.title = `Show ${name} (L)`;
      tile.inset.style.transform = "";
      tile.hold.after(tile.inset);
    }

    squeezeTile(tile);
    placeCaptions();
  };

  /** Shows one of a camera's views, such as its telephoto lens, kept for next time. */
  const setLens = (camera: Camera, key: string) => {
    if (key === camera.views[0]?.key) lenses.delete(camera.id);
    else lenses.set(camera.id, key);

    remember({ lenses: Object.fromEntries(lenses) });

    const tile = tiles.find((shownTile) => shownTile.stream.id === camera.id);

    // Both play already, so they only swap places
    if (tile?.inset?.dataset["view"] === key) {
      [tile.player, tile.inset] = [tile.inset, tile.player];
      placeViews(tile);
      tile.figure.toggleAttribute(
        "data-loading",
        tile.player?.hasAttribute("data-loading") === true,
      );

      if (paused) showHeld(tile);
    }

    showPicked();
  };

  /** The picked camera's next view, round to its first. */
  const nextLens = () => {
    const camera = streams.find((stream) => stream.id === picked);

    if (camera === undefined || camera.views.length < 2) return;

    const at = camera.views.findIndex(
      (view) => view.key === viewOf(camera)?.key,
    );

    const next = camera.views[(at + 1) % camera.views.length];

    if (next !== undefined) setLens(camera, next.key);
  };

  // A camera with only a still picture shows a new one every few seconds, or
  // as often as it sends them, while the page shows and isn't paused. One
  // still on its way is waited for, so a slow link isn't asked for more
  setInterval(() => {
    if (paused || !shown() || document.hidden) return;

    const now = performance.now();

    for (const tile of tiles) {
      if (tile.picture === null) continue;

      const { stillEvery: sent } = tile.stream;
      const every = sent === null ? stillEvery : sent * 1000;

      // A check that's a little early counts, or it would wait for the next
      const due = tile.picture.complete ? every - stillCheck / 2 : stillWait;

      if (now - tile.stillAsked >= due) connect(tile);
    }
  }, stillCheck);

  /** Puts each source's problem over its cameras' tiles, and takes it off once it's gone. */
  const showTileProblems = () => {
    for (const tile of tiles) {
      const problem = problems.get(tile.stream.source);

      tile.figure.querySelector(".live-problem")?.remove();
      tile.figure.toggleAttribute("data-problem", problem !== undefined);

      if (problem !== undefined) {
        const note = element("p", problem);

        note.className = "live-problem";
        // Under the caption, so the camera's name still shows
        tile.figure.querySelector("figcaption")?.before(note);
      }
    }
  };

  /** Each player's drawing, by player. */
  const drawings = new WeakMap<LivePlayer, Drawing>();

  /**
   * On the page a player makes its video: the page's controls stand in for
   * the video's own, and it starts quiet until its sound is picked. Its
   * frames are watched, carrying on from `last`, the player it took over from.
   */
  const prepare = (player: LivePlayer, last?: Drawing) => {
    const video = player.querySelector("video");

    if (video === null) return;

    video.controls = false;
    video.muted = true;

    const drawing: Drawing = {
      stream: last?.stream ?? null,
      since: performance.now(),
      flowing: null,
      drewBefore:
        last !== undefined && (last.drewBefore || last.flowing !== null),
      wait: last?.wait ?? stalledAfter,
    };

    drawings.set(player, drawing);

    // A frame shown, not one only decoded: after a break a stream's clock can
    // run on past its picture, with every frame it decodes dropped
    const drawn = () => {
      const now = performance.now();

      if (drawing.flowing === null || now - drawing.since > flowBreak) {
        drawing.flowing = now;
      }

      // Only frames that keep coming count as the new player having helped
      if (now - drawing.flowing >= stalledAfter) drawing.wait = stalledAfter;

      drawing.since = now;
      video.requestVideoFrameCallback(drawn);
    };

    video.requestVideoFrameCallback(drawn);

    // The browser mutes sound that started without a click or a key, so
    // it's held back until the next one, still on for that camera
    video.addEventListener("volumechange", () => {
      const shown = soundTile();

      if (
        video.muted &&
        !soundHeld &&
        shown?.player === player &&
        soundOf(shown.stream).on &&
        pipCamera() !== shown.stream.id
      ) {
        soundHeld = true;
        showSound();
      }
    });
  };

  /** Puts the page's worth of cameras in the grid, and starts them unless paused. */
  /** A player in the corner swaps with the big one, by a click or Enter. */
  const listenPlayer = (tile: Tile, each: LivePlayer) => {
    each.addEventListener("click", () => {
      const key = each.dataset["view"];

      if (each === tile.inset && key !== undefined) setLens(tile.stream, key);
    });

    // A double click on it doesn't go to one camera alone
    each.addEventListener("dblclick", (event) => {
      if (each === tile.inset) event.stopPropagation();
    });

    each.addEventListener("keydown", (event) => {
      if (each !== tile.inset || !["Enter", " "].includes(event.key)) return;

      event.preventDefault();
      event.stopPropagation();
      each.click();
    });
  };

  const render = () => {
    if (grid === null || !shown()) return;

    page = Math.min(page, pages() - 1);
    grid.removeAttribute("aria-busy");

    tiles = streams
      .slice(page * size(), page * size() + size())
      .map((stream) => {
        const figure = element("figure");
        const hold = element("canvas");
        const shownView = viewOf(stream);

        const otherView = stream.views.find(
          (view) => view.key !== shownView?.key,
        );

        const player =
          stream.live === null ? null : livePlayer(stream, shownView);

        // Its other view in the corner, unless the address leaves it out
        const inset =
          player !== null && otherView !== undefined && has("lens")
            ? livePlayer(stream, otherView)
            : null;

        const picture = player === null ? element("img") : null;

        figure.className = "live-tile";
        figure.dataset.loading = "";
        // Its own name, so a change of layout moves it to its new place
        figure.style.viewTransitionName = transitionName("camera", stream.id);
        hold.className = "live-hold";
        hold.setAttribute("aria-hidden", "true");

        if (player !== null) figure.append(player);

        if (picture !== null) {
          picture.className = "live-still";
          // A drag moves the picture around, not a copy of it
          picture.draggable = false;
          picture.alt = "";
          picture.addEventListener("load", () => {
            delete figure.dataset.loading;
            showZoom();
          });
          figure.append(picture);
        }

        // Its name, in a button that hides every camera's label
        const caption = element("figcaption");
        const sights = element("div");

        caption.append(captionButton(cameraLabel(stream.id), toggleCaptions));
        sights.className = "live-sights";
        figure.append(hold, sights, caption);

        const status = stream.status ? statusLabel() : null;

        if (status !== null) {
          statuses.paint(status, stream.id);
          figure.append(status);
        }

        figure.addEventListener("click", () => pick(stream.id));

        figure.addEventListener("dblclick", () => {
          pick(stream.id);

          if (has("layout")) toggleSolo();
        });

        const tile: Tile = {
          stream,
          figure,
          player,
          picture,
          stillAsked: 0,
          hold,
          inset,
          sights,
          status,
        };

        for (const each of [player, inset]) {
          if (each !== null) listenPlayer(tile, each);
        }

        placeViews(tile);
        showSights(tile);

        return tile;
      });

    // The pick stays on the page: one camera alone is always picked, and
    // among several a pick that's moved off the page is cleared
    if (!tiles.some((tile) => tile.stream.id === picked)) {
      picked = size() === 1 ? tiles[0]?.stream.id : undefined;
      keepPlace();
    }

    if (streams.length === 0) {
      grid.replaceChildren(element("p", "No cameras have a signal"));
      grid.firstElementChild?.classList.add("live-empty");
    } else {
      grid.replaceChildren(...tiles.map((tile) => tile.figure));
    }

    arrangeGrid(grid);

    stopWaiting();

    for (const tile of tiles) {
      for (const player of [tile.player, tile.inset]) {
        if (player !== null) prepare(player);
      }

      if (!paused) connect(tile);
    }

    showTileProblems();
    showPicked();
    showControls();
    syncCaptions();
    placeCaptions();
    statuses.ask();
  };

  const setLayout = (next: Layout) => {
    // A count of every camera there is, by its digit, is All
    const wanted = next !== "all" && next >= count() ? "all" : next;

    if (wanted === layout || !layoutsFor(count()).includes(wanted)) return;

    // The first camera shown stays in view
    page = wanted === "all" ? 0 : Math.floor((page * size()) / wanted);
    layout = wanted;
    solo = undefined;
    keepPlace();
    void withViewTransition(render);
  };

  /** Smart tiling or fixed layouts, kept in this browser. */
  const setTiling = (next: Tiling) => {
    if (next === tiling) return;

    tiling = next;
    remember({ tiling });

    void withViewTransition(() => {
      if (grid !== null) arrangeGrid(grid);

      showZoom();
    });
    showControls();
  };

  /** Shows a page, by its number from the first. */
  const goTo = (next: number) => {
    if (next === page || next < 0 || next >= pages()) return;

    page = next;
    keepPlace();
    void withViewTransition(render);
  };

  const step = (by: -1 | 1) => {
    if (pages() > 1) goTo((page + by + pages()) % pages());
  };

  /** Back from one camera alone to the layout it came from, at the page with the camera now picked. */
  const endSolo = () => {
    if (solo === undefined) return;

    const index = streams.findIndex((stream) => stream.id === picked);

    layout = solo.layout;
    page =
      index === -1 || layout === "all" ? solo.page : Math.floor(index / layout);
    solo = undefined;
    keepPlace();
  };

  const leaveSolo = () => {
    if (solo === undefined) return;

    endSolo();
    void withViewTransition(render);
  };

  /** The picked camera alone, or the first on the page; false where there's none. */
  const startSolo = () => {
    const index = streams.findIndex((stream) => stream.id === picked);
    const at = index === -1 ? page * size() : index;
    const camera = streams[at];

    if (camera === undefined) return false;

    solo = { layout, page };
    picked = camera.id;
    layout = 1;
    page = at;
    keepPlace();

    return true;
  };

  /** The picked camera alone, or back to the layout it came from. */
  const toggleSolo = () => {
    if (solo !== undefined) {
      leaveSolo();

      return;
    }

    if (startSolo()) void withViewTransition(render);
  };

  /**
   * Moves the pick to the nearest camera that way on the page; past the
   * left or right edge, onto the previous or next page.
   */
  const move = (key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown") => {
    const current = tiles.find((tile) => tile.stream.id === picked);

    if (current === undefined) {
      if (tiles[0] !== undefined) pick(tiles[0].stream.id);

      return;
    }

    const way = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    }[key];

    const middle = (tile: Tile) => {
      const box = tile.figure.getBoundingClientRect();

      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    };

    const from = middle(current);

    // Ahead that way, and as little off to the side as can be
    const nearest = tiles
      .map((tile) => {
        const to = middle(tile);
        const ahead = (to.x - from.x) * way.x + (to.y - from.y) * way.y;

        const aside = Math.abs(
          (to.x - from.x) * way.y + (to.y - from.y) * way.x,
        );

        return { tile, ahead, score: ahead + aside * 2 };
      })
      .reduce<{ tile: Tile; score: number } | undefined>(
        (best, each) =>
          each.ahead > 1 && (best === undefined || each.score < best.score)
            ? each
            : best,
        undefined,
      );

    if (nearest !== undefined) {
      pick(nearest.tile.stream.id);

      return;
    }

    if (way.x === 0 || pages() <= 1) return;

    const next = (page + way.x + pages()) % pages();
    const onNext = streams.slice(next * size(), next * size() + size());
    const camera = way.x < 0 ? onNext.at(-1) : onNext[0];

    if (camera !== undefined) picked = camera.id;

    goTo(next);
  };

  const togglePause = () => {
    if (streams.length === 0) return;

    paused = !paused;

    if (paused) stopWaiting();

    for (const tile of tiles) {
      // A still picture stays as it is while paused
      if (tile.player === null) {
        if (!paused) connect(tile);
      } else if (paused) {
        // The last frame stays up while the stream is closed, each view's
        // its own, for a swap while paused
        for (const player of [tile.player, tile.inset]) {
          const frame = player === null ? undefined : frameOf(tile, player);

          if (player !== null && frame !== undefined) {
            held.set(player, frame);
            // Paused before its video was drawn, its frame shows instead
            endLoading(tile, player);
          }

          player?.ondisconnect();
        }

        showHeld(tile);
      } else {
        connect(tile);
      }
    }

    showControls();
  };

  /** Saves a still of the picked camera, or the first shown. */
  const capture = () => {
    const tile =
      tiles.find((shownTile) => shownTile.stream.id === picked) ?? tiles[0];

    if (tile === undefined) return;

    const video = tile.player?.querySelector("video") ?? null;

    // Paused, the held frame is the picture; a camera with only a still
    // saves the one it shows
    const source =
      tile.picture ??
      (tile.hold.hasAttribute("data-shown") || video === null
        ? tile.hold
        : video);

    const size = sizeOf(source);

    // A squeezed stream's frame is saved at the picture's own shape
    const { width, height } =
      source instanceof HTMLVideoElement
        ? drawnSize(size.width, size.height, ratioOf(tile))
        : size;

    if (width === 0) return;

    const canvas = element("canvas");

    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(source, 0, 0, width, height);

    // Pending while the still's made, still taking another press
    void captureButton?.waitFor(
      (async () => {
        // A still is full quality, so the small stream playing isn't saved:
        // go2rtc takes a frame of the main one
        const live = liveOf(tile.stream);

        const full =
          !paused &&
          tile.picture === null &&
          live !== null &&
          streamNow(live).name !== live.main
            ? await mainFrame(live.main)
            : undefined;

        const blob =
          full ??
          (await new Promise<Blob | null>((resolve) => {
            canvas.toBlob(resolve, "image/jpeg", 0.92);
          }));

        if (blob === null) return;

        const href = URL.createObjectURL(blob);
        const link = element("a");

        link.href = href;
        link.download = `${fileName(tile.stream.id)}_live_${fileTime()}.jpg`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 10_000);
      })(),
    );
  };

  /** Whether any picture showing has a sub stream, so the choices differ. */
  const hasSmall = () =>
    tiles.some((tile) =>
      [tile.player, tile.inset].some(
        (player) =>
          player !== null && (liveOfPlayer(tile, player)?.sub ?? null) !== null,
      ),
    );

  /** The Quality menu, marked while it's not on Automatic. */
  const showQuality = () => {
    if (qualityMenu === null) return;

    qualityMenu.hidden = !has("quality") || !hasSmall();
    qualityMenu.label = `Quality: ${qualityLabel(quality)} (Q)`;
    qualityMenu.active = quality !== "automatic";
    qualityMenu.items = qualityItems(quality, qualityDescriptions);
  };

  /**
   * Plays a camera's view in a new player, its last frame up until that plays,
   * started by `start`.
   */
  const reconnect = (
    tile: Tile,
    old: LivePlayer,
    frame: HTMLCanvasElement | undefined,
    start = connectPlayer,
  ) => {
    const fresh = livePlayer(
      tile.stream,
      tile.stream.views.find((view) => view.key === old.dataset["view"]),
    );

    old.ondisconnect();
    old.replaceWith(fresh);

    if (tile.player === old) tile.player = fresh;
    else tile.inset = fresh;

    listenPlayer(tile, fresh);
    placeViews(tile);
    prepare(fresh, drawings.get(old));

    if (frame !== undefined) held.set(fresh, frame);

    if (tile.player === fresh) showHeld(tile);

    start(tile, fresh);
  };

  /**
   * Replaces each player that has drawn no frame for its wait while it should
   * be playing: one can stay connected with a frozen picture, such as after
   * its camera drops and comes back, and only a new one draws again.
   */
  const replaceStalled = (playing: boolean) => {
    const now = performance.now();
    let replaced = false;

    for (const tile of tiles) {
      for (const player of [tile.player, tile.inset]) {
        if (player === null) continue;

        const drawing = drawings.get(player);

        if (drawing === undefined) continue;

        // Its wait doesn't count while it's waiting its turn or starting, or
        // in the browser's own picture in picture, where a new one can't go
        if (
          !playing ||
          starting.has(player) ||
          waiting.some((next) => next.player === player) ||
          document.pictureInPictureElement === player.querySelector("video")
        ) {
          drawing.since = now;

          continue;
        }

        const first = drawing.flowing === null;

        // One that has never drawn may only be slow to start
        if (first && !drawing.drewBefore) continue;

        const wait =
          first && liveOfPlayer(tile, player)?.slowStart === true
            ? Math.max(drawing.wait, slowStartWait)
            : drawing.wait;

        if (now - drawing.since < wait) continue;

        drawing.wait = Math.min(longestStall, drawing.wait * 2);
        reconnect(
          tile,
          player,
          frameOf(tile, player) ?? held.get(player),
          startInTurn,
        );
        replaced = true;
      }
    }

    if (!replaced) return;

    startWaiting();
    showZoom();
    showSound();
  };

  let checked = performance.now();
  // The frame asked for at a check, until it runs
  let asked: number | null = null;

  setInterval(() => {
    const now = performance.now();
    // A tick long overdue means the page slept, so no player was drawing
    const slept = now - checked > 5000;
    // A frame still not run means the browser isn't drawing the page, though
    // it isn't hidden, such as a dashboard's frame scrolled out of sight
    const undrawn = asked !== null;

    checked = now;
    asked ??= requestAnimationFrame(() => {
      asked = null;
    });
    replaceStalled(
      !slept && !undrawn && !paused && shown() && !document.hidden,
    );
  }, 1000);

  /**
   * Plays in another quality. Only the players whose stream it changes load
   * again, and a paused view stays paused, loading it when it plays on.
   */
  const setQuality = (next: Quality) => {
    // Each frame at the shape it's drawn at before the change
    const frames = new Map<LivePlayer, HTMLCanvasElement | undefined>(
      tiles.flatMap((tile) =>
        [tile.player, tile.inset].flatMap((player) =>
          player === null
            ? []
            : [[player, frameOf(tile, player) ?? held.get(player)] as const],
        ),
      ),
    );

    quality = next;
    remember({ quality });

    for (const tile of tiles) {
      for (const player of [tile.player, tile.inset]) {
        if (player === null || paused) continue;

        const live = liveOfPlayer(tile, player);
        const playing = player.dataset["stream"];

        // One still waiting its turn to start takes the new stream as it does
        if (
          live === null ||
          playing === undefined ||
          playing === streamNow(live).name
        ) {
          continue;
        }

        reconnect(tile, player, frames.get(player));
      }

      squeezeTile(tile);
    }

    showQuality();
    showZoom();
    showSound();
    placeCaptions();
  };

  if (qualityMenu !== null) {
    qualityMenu.setAttribute("icon", phHighDefinition);
    qualityMenu.setAttribute("aria-keyshortcuts", "q");
    on(qualityMenu, "select", (event) => {
      if (isQuality(event.detail.value)) setQuality(event.detail.value);
    });
  }

  /** The camera the picture in picture window is for: the picked one, or the first shown. */
  const pipTile = () => {
    const tile =
      tiles.find((shownTile) => shownTile.stream.id === picked) ?? tiles[0];

    return tile?.player === null ? undefined : tile;
  };

  /**
   * Picture in picture, where the browser has it and any camera plays live,
   * pressed while the camera it's for is in the window.
   */
  const showPip = () => {
    if (pipButton === null) return;

    const tile = pipTile();
    const open = tile !== undefined && pipCamera() === tile.stream.id;

    pipButton.hidden =
      !has("pip") ||
      !pipEnabled() ||
      !streams.some((stream) => stream.live !== null);
    pipButton.disabled = tile === undefined;
    pipButton.pressed = open;
    setIcon(
      pipButton,
      phPictureInPicture,
      open ? "Close picture in picture (I)" : "Picture in picture (I)",
    );
  };

  /**
   * The picked camera, or the first shown, into the picture in picture
   * window, where it plays on whatever the app does, or out of it again.
   * Playing, its player goes over as it is, so the window opens at once,
   * and the tile starts another, its last frame up until that plays.
   * Paused, the window starts its own, from the stream picked.
   */
  const togglePip = () => {
    const tile = pipTile();
    const old = tile?.player ?? null;

    if (tile === undefined || old === null) return;

    if (pipCamera() === tile.stream.id) {
      void closePip();

      return;
    }

    const sound =
      has("sound") && hasSound(tile.stream) ? soundOf(tile.stream) : quiet;

    const view = tile.stream.views.find(
      (shownView) => shownView.key === old.dataset["view"],
    );

    const fresh = livePlayer(tile.stream, view);
    const video = old.querySelector("video");

    if (
      paused ||
      video === null ||
      video.readyState < HTMLMediaElement.HAVE_METADATA
    ) {
      const live = liveOfPlayer(tile, old);

      if (live === null) return;

      fresh.src = streamAddress(streamNow(live).name);
      void openPip(tile.stream.id, fresh, sound);

      return;
    }

    const frame = frameOf(tile, old);

    tile.player = fresh;
    placeViews(tile);
    prepare(fresh, drawings.get(old));

    if (frame !== undefined) {
      held.set(fresh, frame);
      showHeld(tile);
    }

    connectPlayer(tile, fresh);
    void openPip(tile.stream.id, old, sound);
    showZoom();
    showSound();
  };

  onPipChange(() => {
    showPip();
    showSound();
  });

  const pager = cameraPager({
    onLayout: setLayout,
    onTiling: setTiling,
    onPage: (next) => {
      goTo(next);
      requestAnimationFrame(() =>
        stage?.focus({ preventScroll: true, focusVisible: false }),
      );
    },
    onStep: step,
  });

  // Smart tiling follows the space the cameras have, as the window's size
  // changes or they go full screen, and every layout fits the camera panel
  // to what's left as it comes and goes
  const area = grid?.parentElement ?? null;

  if (grid !== null && area !== null) {
    new ResizeObserver(() => {
      arrangeGrid(grid);

      if (tiling === "smart") showZoom();
    }).observe(area);
  }

  playButton?.addEventListener("click", togglePause);
  captionsButton?.addEventListener("click", toggleCaptions);
  captureButton?.addEventListener("click", capture);
  pipButton?.addEventListener("click", togglePip);

  fullscreenToggle(fullscreenButton, stage);

  const help = helpToggle(shortcutsPopover, helpButton, stage);

  // On a touch screen: one finger across the cameras moves on or back a
  // page, and three up or down open or close the help
  if (stage !== null) {
    onSwipe(
      stage,
      (swipe) => {
        if (
          (has("help") && help.swipe(swipe)) ||
          swipe.fingers !== 1 ||
          !has("layout")
        ) {
          return;
        }

        if (swipe.direction === "left") step(1);
        else if (swipe.direction === "right") step(-1);
      },
      { ignore: swipeIgnore },
    );
  }

  // Zoom, each camera's its own and kept, once in tiles and once alone, as
  // on the Recordings page, and each of a camera's views its own, since
  // their pictures differ. A drag or the wheel on a camera picks it
  const zoomTileOf = (tile: Tile): ZoomTile => {
    const view = viewOf(tile.stream);

    return {
      id:
        view === undefined || view.key === tile.stream.views[0]?.key
          ? tile.stream.id
          : `${tile.stream.id}#${view.key}`,
      figure: tile.figure,
      parts: [tile.player, tile.picture, tile.hold].flatMap((part) =>
        part === null ? [] : [part],
      ),
      size: () => {
        const source =
          tile.picture ?? tile.player?.querySelector("video") ?? null;

        const size = source === null ? { width: 0, height: 0 } : sizeOf(source);

        // A squeezed stream's frame is drawn at the picture's own shape
        return source instanceof HTMLVideoElement
          ? drawnSize(size.width, size.height, ratioOf(tile))
          : size;
      },
    };
  };

  const zoom = pictureZoom({
    tiles: () => tiles.map(zoomTileOf),
    picked: () => {
      const tile = tiles.find((shownTile) => shownTile.stream.id === picked);

      return tile === undefined ? undefined : zoomTileOf(tile);
    },
    // Left out, each picture shows whole, whatever it was kept at
    views: () => (has("zoom") ? viewsNow() : wholeViews),
    off: () => !has("zoom"),
    zoomOut: zoomOutButton,
    zoomFit: zoomFitButton,
    zoomIn: zoomInButton,
    fit: fitToggle,
    onPick: (zoomed) => {
      const tile = tiles.find((shown) => shown.figure === zoomed.figure);

      if (tile !== undefined) pick(tile.stream.id);
    },
    steers: (tile, gesture) => steer.steers(tile.figure, gesture),
    onChange: () => {
      keepViews();
      placeCaptions();
    },
  });

  showZoom = zoom.show;

  // Each camera's name clear of its picture as it shows, zoomed or not
  placeCaptions = eachFrame(() => {
    for (const tile of tiles) {
      const caption = tile.figure.querySelector("figcaption");
      const shown = tile.picture ?? tile.player;

      const box =
        shown === null
          ? undefined
          : pictureBox(shown, zoomTileOf(tile).size(), tile.figure);

      if (tile.status !== null) placeStatus(tile.status, box, tile.figure);

      if (caption !== null) placeCaption(caption, box);
    }
  });

  if (grid !== null) {
    const resized = new ResizeObserver(placeCaptions);

    resized.observe(grid);

    if (area !== null) resized.observe(area);

    // A picture's size known or changed, which media events tell only the
    // video, and a still's once it loads
    for (const type of ["loadedmetadata", "resize", "load"]) {
      grid.addEventListener(type, placeCaptions, { capture: true });
    }
  }

  const keys = new Map<string, () => void>([
    [" ", togglePause],
    ["k", togglePause],
    ["ArrowLeft", () => move("ArrowLeft")],
    ["ArrowRight", () => move("ArrowRight")],
    ["ArrowUp", () => move("ArrowUp")],
    ["ArrowDown", () => move("ArrowDown")],
    ["PageUp", () => step(-1)],
    ["PageDown", () => step(1)],
    ["Enter", toggleSolo],
    [
      "Escape",
      () => {
        if (steer.on()) toggleMove();
        else if (solo === undefined) unpick();
        else leaveSolo();
      },
    ],
    ["Backspace", leaveSolo],
    // In Move mode, the lens zooms where it changes the picture shown
    ["+", () => steer.zoomStep(1) || (has("zoom") && zoom.step(1))],
    ["=", () => steer.zoomStep(1) || (has("zoom") && zoom.step(1))],
    ["-", () => steer.zoomStep(-1) || (has("zoom") && zoom.step(-1))],
    ["0", zoom.whole],
    ["s", capture],
    ["i", togglePip],
    ["m", toggleMove],
    ["p", () => picture.toggle()],
    ["u", toggleSound],
    ["Shift+ArrowUp", () => stepVolume(1)],
    ["Shift+ArrowDown", () => stepVolume(-1)],
    ["l", nextLens],
    ["z", zoom.toggleFill],
    ["f", () => fullscreenButton?.click()],
    ["?", help.toggle],
    [captionKey, toggleCaptions],
    [
      "q",
      () => {
        // Nothing to pick while the menu's hidden
        if (qualityMenu?.hidden === false) setQuality(nextQuality(quality));
      },
    ],
    // A digit key for each count up to 9, and A for All
    ...Array.from(
      { length: keyedLayouts },
      (_, index): [string, () => void] => [
        String(index + 1),
        () => setLayout(index + 1),
      ],
    ),
    ["a", () => setLayout("all")],
    ["t", () => setTiling(tiling === "smart" ? "fixed" : "smart")],
  ]);

  /** The part each key works, so its key does nothing once that's left out. */
  const keyParts = new Map<string, LiveFeature>([
    [" ", "pause"],
    ["k", "pause"],
    ["PageUp", "layout"],
    ["PageDown", "layout"],
    ["Enter", "layout"],
    ["Backspace", "layout"],
    ["a", "layout"],
    ["t", "layout"],
    ...Array.from(
      { length: keyedLayouts },
      (_, index): [string, LiveFeature] => [String(index + 1), "layout"],
    ),
    ["0", "zoom"],
    ["z", "zoom"],
    ["s", "capture"],
    ["i", "pip"],
    ["m", "move"],
    ["p", "picture"],
    ["u", "sound"],
    ["Shift+ArrowUp", "sound"],
    ["Shift+ArrowDown", "sound"],
    ["l", "lens"],
    ["q", "quality"],
    ["f", "fullscreen"],
    ["?", "help"],
    [captionKey, "caption"],
  ]);

  /** The arrow keys, which steer the camera in Move mode while they're held. */
  const isArrow = (
    key: string | undefined,
  ): key is "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" =>
    key === "ArrowLeft" ||
    key === "ArrowRight" ||
    key === "ArrowUp" ||
    key === "ArrowDown";

  // The keys work the cameras while the focus is among them or their
  // controls, so typing elsewhere never sets one off. An embed has nothing
  // else, so its keys work with nothing focused, and it never takes the
  // focus from a page it's in
  document.addEventListener("keydown", (event) => {
    if (!shown() || stage === null) return;

    const key = shortcutKey(event, embedded ? {} : { within: stage });

    if (steer.on() && isArrow(key)) {
      event.preventDefault();

      if (!event.repeat) steer.key(key, true);

      return;
    }

    const action = keys.get(key ?? "");
    const part = keyParts.get(key ?? "");

    // Enter on a control presses it, as it should
    const onControl = event.target !== stage && event.target !== document.body;

    if (
      action === undefined ||
      (part !== undefined && !has(part)) ||
      (key === "Enter" && onControl)
    ) {
      return;
    }

    event.preventDefault();
    action();
  });

  // Whatever has the focus by then, a key let go stops it
  document.addEventListener("keyup", (event) => {
    if (isArrow(event.key)) steer.key(event.key, false);
  });

  const focus = focusOnPress(stage, stage);

  // A click on the space around the cameras clears the pick, as Esc does.
  // Where the press began counts, so a drag off a tile keeps it
  let pressedOnCamera = false;

  stage?.addEventListener("pointerdown", (event) => {
    pressedOnCamera = event
      .composedPath()
      .some(
        (target) =>
          target instanceof Element &&
          target.matches(
            ".live-tile, .player-controls, .live-steer-dock, gw-popover, gw-sheet",
          ),
      );
  });

  stage?.addEventListener("click", () => {
    if (!pressedOnCamera) unpick();
  });

  /** The parts on the control bar, which goes once they're all left out. */
  const barParts: ReadonlyArray<LiveFeature> = [
    "layout",
    "pause",
    "sound",
    "zoom",
    "light",
    "picture",
    "quality",
    "caption",
    "capture",
    "pip",
    "help",
    "fullscreen",
  ];

  /** Shows the controls for the parts the address leaves in, and only those. */
  const showParts = () => {
    const parts: ReadonlyArray<readonly [Element | null, boolean]> = [
      [pagerRow, has("layout")],
      [playButton, has("pause")],
      [zoomPill, has("zoom")],
      // Between the zoom and the buttons after it, while both show
      [
        zoomDivider,
        has("zoom") &&
          (
            [
              "light",
              "picture",
              "quality",
              "caption",
              "capture",
              "pip",
              "help",
              "fullscreen",
            ] as const
          ).some((part) => has(part)),
      ],
      [captionsButton, has("caption")],
      [captureButton, has("capture")],
      [helpButton, has("help")],
      [fullscreenButton, has("fullscreen")],
      [controlBar, has("controls") && barParts.some((part) => has(part))],
    ];

    for (const [part, kept] of parts) part?.toggleAttribute("hidden", !kept);

    stage?.toggleAttribute("data-no-caption", !has("caption"));
    showPicture();
    light.show();
    showQuality();
    showPip();
    showSound();
  };

  /** The cameras to show: every one, or those the address asks for, in its order. */
  const choose = () => {
    streams =
      only === undefined
        ? all
        : only.flatMap((id) => all.filter((camera) => camera.id === id));

    // A paged layout as big as the cameras there are now shows them all
    if (!layoutsFor(streams.length).includes(layout)) layout = "all";
  };

  placeholders();
  showControls();
  syncCaptions();

  return {
    open: (options) => {
      const key = JSON.stringify(options);

      if (key === opened) return;

      opened = key;
      embedded = options.embed === true;
      off = new Set(options.hide);

      const next =
        options.cameras ??
        (options.camera === undefined ? undefined : [options.camera]);

      // The cameras an address shows alone start all at once, the one it
      // picks marked out, and leaving them goes back to where Live was. An
      // embed starts the same way, never where Live was left
      if (next !== undefined || embedded) {
        before ??= embedded ? undefined : { layout, page, picked };
        layout = "all";
        page = 0;
        picked = options.camera ?? (next?.length === 1 ? next[0] : undefined);
      } else if (before !== undefined) {
        ({ layout, page, picked } = before);
        before = undefined;
      }

      only = next;
      solo = undefined;
      showParts();

      if (!loaded) {
        placeholders();

        return;
      }

      choose();

      if (shown()) void withViewTransition(render);
    },
    show: async (cameras) => {
      stuck = await definePlayer(go2rtcPath).then(
        () => false,
        () => true,
      );

      if (stuck) return;

      // Where the source can't tell whether there's a picture, it's tried;
      // a camera with only a still picture shows that
      all = cameras.filter(
        (camera) =>
          (camera.live !== null || camera.still) && camera.signal !== false,
      );

      loaded = true;
      choose();

      // Kept for next time's placeholders
      remember({ count: all.length });

      paused = false;

      // Arriving, the page's own swap brings the cameras in, and a second
      // transition would skip it
      if (tiles.length === 0) {
        render();

        return;
      }

      // Cameras added or gone slide the rest to their new places
      void withViewTransition(render);
    },
    stuck: () => stuck,
    showProblems: (next) => {
      problems = next;
      showTileProblems();
    },
    stop: () => {
      glide.settle();
      steer.leave();
      picture.close();
      light.leave();
      statuses.leave();
      tiles = [];
      // Back to placeholders, so the page comes back without a jump
      placeholders();
    },
    focus,
    showEvent: (event) => showSight(event, Date.now()),
    showEvents: (recent) => {
      const newest = new Set<string>();

      // Only each camera's newest of each kind counts, if it's recent enough
      for (const event of recent) {
        const key = `${event.camera ?? ""} ${event.kind}`;
        const at = Date.parse(event.receivedAt);

        if (newest.has(key)) continue;

        newest.add(key);

        // An end counts only over an older start, whose own end the page missed
        const until =
          event.camera !== null && isSightKind(event.kind)
            ? seeing.get(event.camera)?.get(event.kind)
            : undefined;

        if (
          event.active === false
            ? until !== undefined && until < at + sightFor
            : Date.now() - at < sightFor
        ) {
          showSight(event, at);
        }
      }
    },
  };
};
