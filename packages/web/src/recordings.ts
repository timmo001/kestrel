/**
 * The Recordings page, laid out as the recorder's own client lays out
 * playback: the video, a row of controls under it, then the day's timeline,
 * filling the window, with the clip and the day's recordings below. Play,
 * Stop, a frame at a time, the recordings either side, speed, quality, Cut for a
 * clip, Capture for a still and Download, then the recorder's clock, zoom
 * and full screen. The cameras and day come from the address, without a day
 * it's today; where it was, its speed, quality and the timeline's zoom are kept
 * in this browser for next time, and the picture's zoom only while the page is
 * open.
 */
import {
  cameraParts,
  LocalTime,
  type Camera,
  type CameraId,
  type Recording,
} from "@timmo001/kestrel-core";
import {
  on,
  onSwipe,
  shortcutKey,
  type SwipeDirection,
  type TableRow,
} from "@timmo001/groundwork-ui";
import { isText, keep, keptAt } from "@timmo001/groundwork-ui/kept.ts";
import { Option, Schema } from "effect";
import { SavedCamera } from "./addresses.ts";
import { call } from "./api.ts";
import { cameraLabel, fileName } from "./cameras.ts";
import {
  phBellRinging,
  phCamera,
  phCaretLeft,
  phCaretLineRight,
  phCaretRight,
  phDownloadSimple,
  phGauge,
  phHighDefinition,
  phLightning,
  phMagnifyingGlassMinus,
  phMagnifyingGlassPlus,
  phQuestionMark,
  phPause,
  phPlay,
  phScissors,
  phSkipBack,
  phSkipForward,
  phSquaresFour,
  phStop,
} from "./icons.ts";
import { mostCameras, playerGroup, type GroupTile } from "./player-group.ts";
import {
  eventSpans,
  nextMoment,
  nextSpan,
  previousMoment,
  previousSpan,
  sightingsOf,
  spanAt,
  type Sighting,
  type Span,
  type Track,
} from "./moments.ts";
import {
  clipUrl,
  fromSeconds,
  toSeconds,
  type Clip,
} from "./recording-player.ts";
import {
  isQuality,
  nextQuality,
  qualityItems,
  qualityLabel,
  type Quality,
} from "./quality.ts";
import type { RecordingsSearch } from "./router.ts";
import {
  actionsColumn,
  clock,
  controlIcon,
  element,
  eventTime,
  eventTones,
  find,
  focusOnPress,
  fullscreenToggle,
  helpToggle,
  isoDay,
  isSightKind,
  localDate,
  playerIcons,
  reasonChips,
  reasonTones,
  recordingRow,
  seconds,
  type SightKind,
  timeFormat,
  swipeIgnore,
} from "./shared.ts";
import {
  clockOf,
  minimumSpan,
  spanLabel,
  timelineFor,
  type TimelineSpan,
} from "./timeline.ts";
import { tilingItems, tilingOf, type TilingMode } from "./tiling.ts";
import { pictureZoom, type PictureView, type ZoomTile } from "./zoom.ts";

// Phosphor's regular icons, as Upkeep uses
const icons = {
  play: phPlay,
  pause: phPause,
  stop: phStop,
  frame: phCaretLineRight,
  previous: phSkipBack,
  next: phSkipForward,
  nextEvent: phBellRinging,
  eventsOnly: phLightning,
  cut: phScissors,
  capture: phCamera,
  download: phDownloadSimple,
  zoomIn: phMagnifyingGlassPlus,
  zoomOut: phMagnifyingGlassMinus,
};

/** The speeds in the Speed menu; any other is typed in from its Custom item. */
const speeds = ["0.5", "1", "2", "4", "8", "16", "24", "32"];

/** The menu's last item, which opens a field for any other speed. */
const customSpeed = "custom";

const slowest = 0.1;
const fastest = 32;

/** What each choice in the Quality menu plays. */
const qualityDescriptions = {
  automatic: "Clear, or Fluent if the recorder can't keep up",
  clear: "Full size, fewer pictures if the recorder can't keep up",
  fluent: "Lighter picture where there is one, else fewer pictures from 4×",
};

const isSpeed = (speed: number) =>
  Number.isFinite(speed) && speed >= slowest && speed <= fastest;

const speedLabel = (speed: string) => `${speed === "0.5" ? "½" : speed}×`;

/** The timeline's zoom levels, in seconds shown across it. */
const timelineZooms = [
  { value: "86400", label: "Day" },
  { value: "14400", label: "4 h" },
  { value: "3600", label: "1 h" },
  { value: "600", label: "10 min" },
];

/** The main stream's frame rate, for a step of one frame. */
const frameSeconds = 1 / 15;

const daySeconds = 24 * 60 * 60;

/** How soon a second press makes a double click, in milliseconds. */
const doublePress = 400;

/** How often where it's playing is kept, in milliseconds. */
const keepEvery = 2000;

/** How often today's recordings are read again, in milliseconds. */
const refreshEvery = 30_000;

/** How often they're read while it follows today's newest as it's recorded. */
const followEvery = 5000;

/** Where this page's settings are kept, as Upkeep keeps its pages'. */
const storageKey = "kestrel.recordings";

/**
 * Where it was playing: a recording and the seconds into it. One kept
 * before camera ids names the recorder's channel instead.
 */
const Position = Schema.Struct({
  camera: Schema.optional(SavedCamera),
  channel: Schema.optional(SavedCamera),
  begin: LocalTime,
  end: LocalTime,
  offset: Schema.Finite,
});

const decodePosition = Schema.decodeUnknownOption(Position);
const decodeCamera = Schema.decodeUnknownOption(SavedCamera);
const decodeCameras = Schema.decodeUnknownOption(Schema.Array(SavedCamera));

/** What's kept, each part checked, since anyone can edit it. */
const kept = () => {
  const values = keptAt(storageKey);

  // Kept before camera ids, the cameras are the recorder's channels by number
  const camera = Option.getOrUndefined(
    decodeCamera(values?.["camera"] ?? values?.["channel"]),
  );

  const ticked = Option.getOrUndefined(
    decodeCameras(values?.["cameras"] ?? values?.["channels"]),
  );

  const position = Option.getOrUndefined(decodePosition(values?.["position"]));
  const positionCamera = position?.camera ?? position?.channel;
  const speed = values?.["speed"];
  const quality = values?.["quality"];
  const tiling = values?.["tiling"];
  const timelineZoom = values?.["timelineZoom"];

  return {
    camera,
    cameras: ticked !== undefined && ticked.length > 0 ? ticked : undefined,
    speed: isText(speed) && isSpeed(Number(speed)) ? speed : "1",
    quality: isQuality(quality) ? quality : "automatic",
    smart: tiling !== "fixed",
    eventsOnly: values?.["eventsOnly"] === true,
    // A preset kept as text before, or any span a pinch or drag left
    timelineZoom:
      Number.isFinite(Number(timelineZoom)) &&
      Number(timelineZoom) >= minimumSpan &&
      Number(timelineZoom) <= daySeconds
        ? Number(timelineZoom)
        : daySeconds,
    position:
      position === undefined || positionCamera === undefined
        ? undefined
        : {
            camera: positionCamera,
            begin: position.begin,
            end: position.end,
            offset: position.offset,
          },
  };
};

/** Starts a file download from a link. */
const save = (href: string, name?: string) => {
  const link = element("a");

  link.href = href;
  link.download = name ?? "";
  link.click();
};

export interface RecordingsOptions {
  /** Asks to show cameras and a day: the page follows once the address does. */
  readonly onPick: (search: RecordingsSearch) => void;
}

export interface RecordingsPage {
  /** The cameras with recordings, and the last day, which is the default one. */
  readonly start: (today: string, cameras: ReadonlyArray<Camera>) => void;
  /** Shows what the address asks for: cameras, a day and a time to play. */
  readonly open: (search: RecordingsSearch) => void;
  /** Follows the address again, asked for while it shows. */
  readonly again: () => void;
  /**
   * Today, each time it's read, and whether the page has just been come back
   * to, from another page or the background.
   */
  readonly today: (today: string, back?: boolean) => void;
  /** Pauses, for when the page is left. */
  readonly pause: () => void;
  /** Gives the player the focus, so the keyboard controls work at once. */
  readonly focus: () => void;
}

/** The Recordings page, wired to its elements. */
export const recordingsPage = (options: RecordingsOptions): RecordingsPage => {
  const dayPicker = find("gw-date-picker", "day");
  const previousDay = find("gw-button", "day-previous");
  const nextDay = find("gw-button", "day-next");
  const cameraSelect = find("gw-select", "camera");
  const table = find("gw-table", "recordings");
  const grid = find("div", "player-grid");
  const view = find("div", "playback-view");
  const stage = find("div", "player-stage");
  const screen = find("div", "player-screen");
  const problem = find("gw-alert", "player-problem");
  const playerClock = find("span", "player-clock");
  const playButton = find("gw-button", "control-play");
  const stopButton = find("gw-button", "control-stop");
  const frameButton = find("gw-button", "control-frame");
  const previousButton = find("gw-button", "control-previous");
  const nextButton = find("gw-button", "control-next");
  const nextEventButton = find("gw-button", "control-next-event");
  const eventsButton = find("gw-button", "control-events");
  const speedMenu = find("gw-menu-button", "control-speed");
  const qualityMenu = find("gw-menu-button", "control-quality");
  const speedCustom = find("gw-popover", "speed-custom");
  const speedOther = find("gw-input", "control-speed-other");
  const cutButton = find("gw-button", "control-cut");
  const captureButton = find("gw-button", "control-capture");
  const downloadButton = find("gw-button", "control-download");
  const zoomOutButton = find("gw-button", "control-zoom-out");
  const zoomFitButton = find("gw-button", "control-zoom-fit");
  const zoomInButton = find("gw-button", "control-zoom-in");
  const fitToggle = find("gw-segmented", "control-fit");
  const fullscreenButton = find("gw-button", "control-fullscreen");
  const helpButton = find("gw-button", "control-help");
  const viewMenu = find("gw-menu-button", "control-view");
  const clipFrom = find("gw-input", "clip-from");
  const clipTo = find("gw-input", "clip-to");
  const clipDownload = find("gw-button", "clip-download");
  const timelineZoomOut = find("gw-button", "timeline-zoom-out");
  const timelineZoomIn = find("gw-button", "timeline-zoom-in");
  const timelinePresets = find("gw-menu-button", "timeline-presets");
  const timelineFoot = find("gw-row", "timeline-foot");

  /** How much of the day the timeline shows. */
  let timelineSpan = 0;

  /**
   * The zoom's menu: its presets, and Events only as a checkbox while the
   * foot is too tight for its own button.
   */
  const showZoomMenu = () => {
    if (timelinePresets === null) return;

    timelinePresets.label = spanLabel(timelineSpan);
    timelinePresets.items = [
      ...timelineZooms.map((zoom) => ({
        value: zoom.value,
        label: zoom.label,
        checked: Number(zoom.value) === timelineSpan,
      })),
      ...(timelineFoot?.hasAttribute("data-tight") === true
        ? [
            {
              value: "events",
              label: "Events only",
              icon: icons.eventsOnly,
              checkbox: true,
              checked: eventsOnly,
              separator: true,
            },
          ]
        : []),
    ];
  };

  /** The timeline's zoom controls for how much it shows, kept for next time. */
  const showTimelineZoom = (seconds: number) => {
    keep(storageKey, { timelineZoom: seconds });
    timelineSpan = seconds;
    showZoomMenu();

    if (timelineZoomOut !== null)
      timelineZoomOut.disabled = seconds >= daySeconds;

    if (timelineZoomIn !== null) {
      timelineZoomIn.disabled = seconds <= minimumSpan;
    }
  };

  const saved = kept();
  let lastDay = "";
  /** The cameras with recordings, in order. */
  let cameras: ReadonlyArray<Camera> = [];
  let day = "";
  /** The picked camera: first and largest, and what Cut and Download act on. */
  let camera: CameraId = "";
  /** Every camera playing, the picked one among them. */
  let ticked: ReadonlyArray<CameraId> = [];
  /** Whether the picked one shows alone, of several ticked. */
  let alone = false;
  /** Smart tiling, sized to the space as on Live, or fixed layouts; kept in this browser. */
  let smart = saved.smart;
  let speed = saved.speed;
  let quality = saved.quality;

  /** What the address asked for before the cameras were known. */
  let waiting: RecordingsSearch | undefined;

  /** What the address last asked for. */
  let asked: RecordingsSearch | undefined;

  /** Whether this is the page showing. */
  let showing = false;

  /** The last `at` played, so the same address doesn't play it again. */
  let playedAt: string | undefined;

  /** Whether the kept position has been offered, which is once. */
  let resumed = false;

  /**
   * Whether the page is opening on a clip, whose tiles shimmer from the start
   * rather than show black until it loads.
   */
  let opening = false;

  /** Each playing camera's recordings on the picked day, earliest first. */
  let tracks: ReadonlyArray<Track> = [];

  /** What every camera saw on the picked day, from its events, earliest first. */
  let sightings: ReadonlyArray<Sighting<SightKind>> = [];

  /** The stretches around their events, which Events only plays and E and W skip between. */
  let spans: ReadonlyArray<Span> = [];

  /** Whether only the events play, the rest skipped; kept in this browser. */
  let eventsOnly = saved.eventsOnly;

  /** Where a skip to an event is headed, until it gets there, so the time before it loads isn't skipped from again. */
  let skipping: { readonly to: number; readonly since: number } | undefined;

  /** All of them together, earliest first, for the table and the timeline's clicks. */
  let recordings: ReadonlyArray<Recording> = [];

  /** Those and the ones that can't be played, as the table lists them. */
  let listed: ReadonlyArray<Recording> = [];

  /** Whether it's played all of today recorded so far and follows on as more comes. */
  let caughtUp = false;

  /** Shows `text` over the player until something else plays. */
  const showNote = (text: string, tone = "warning") => {
    if (problem === null) return;

    problem.setAttribute("tone", tone);
    problem.textContent = text;
    problem.hidden = false;
  };

  const hideNote = () => {
    caughtUp = false;

    if (problem !== null) problem.hidden = true;
  };

  /** Set below: loads a recording from `from` seconds in, playing unless told not to. */
  let playClip: (clip: Clip, from?: number, autoplay?: boolean) => void = () =>
    undefined;

  /** Set below: what the controls, the clock and the timeline show. */
  let showState: () => void = () => undefined;

  let showTime: () => void = () => undefined;

  /** Set below: makes another playing camera the picked one. */
  let pickCamera: (picked: CameraId) => void = () => undefined;

  // A player per camera on one clock; it runs on into the next recording,
  // as the recorder's client does. Each tile shows its own problems
  const player =
    grid === null
      ? undefined
      : playerGroup(grid, {
          onTime: () => showTime(),
          onState: () => showState(),
          onPick: (picked) => pickCamera(picked),
          // Played up to what today's cameras have recorded so far: on at
          // real time, following the newest recording as it grows
          onCaughtUp: () => {
            if (day !== lastDay) return false;

            if (speed !== "1") setSpeed("1");

            if (!caughtUp) {
              showNote(
                "Caught up with what's recorded so far: playing on at 1× as more comes in.",
                "info",
              );
              caughtUp = true;
            }

            return true;
          },
        });

  // Where it's playing is kept every few seconds, and as the page goes, so
  // the page can pick up there next time
  let keptAtTime = 0;

  const keepPosition = (now = false) => {
    const clip = player?.clip();
    const offset = player?.offset();

    if (!now && Date.now() - keptAtTime < keepEvery) return;

    keptAtTime = Date.now();
    keep(storageKey, {
      position:
        clip === undefined || offset === undefined
          ? null
          : {
              camera: clip.camera,
              begin: clip.begin,
              end: clip.end,
              offset: Math.floor(offset),
            },
    });
  };

  window.addEventListener("pagehide", () => keepPosition(true));

  // The timeline: the picked day's recordings, the playhead, and the clip

  /** Where a recorder time falls on the picked day, in seconds, held to the day. */
  const secondOfDay = (time: string) => {
    const date = time.slice(0, 10);

    return date < day ? 0 : date > day ? daySeconds : seconds(time);
  };

  /** Whether `clip` is on the day and cameras the timeline shows. */
  const onTimeline = (clip: Clip) =>
    ticked.includes(clip.camera) && clip.begin.slice(0, 10) === day;

  /** A recording at a second of the picked day on any playing camera, or the next one after it. */
  const recordingAt = (second: number) =>
    recordings.find((recording) => secondOfDay(recording.end) > second);

  const timelineFrame = find("div", "timeline-frame");
  const timelineTrack = find("div", "timeline-track");
  const timelineDay = find("div", "timeline-day");
  const timelineSpans = find("div", "timeline-spans");
  const timelineLabels = find("div", "timeline-labels");
  const timelinePlayhead = find("span", "timeline-playhead");
  const timelineHover = find("span", "timeline-hover");
  const timelineClip = find("span", "timeline-clip");
  const timelineTicks = find("div", "timeline-ticks");
  const timelineEarlier = find("gw-button", "timeline-earlier");
  const timelineLater = find("gw-button", "timeline-later");
  const idleText = find("p", "player-idle");
  const pickText = idleText?.textContent.trim() ?? "";

  /** What to do with nothing playing, by what shows around the picture. */
  const showIdleText = () => {
    if (idleText === null) return;

    if (ticked.length === 0) {
      idleText.textContent = "Pick cameras to watch their recordings";
    } else if (day !== "" && listed.length === 0) {
      idleText.textContent = "Nothing recorded on this day";
    } else if (recordings.length === 0 && listed.length > 0) {
      idleText.textContent =
        "These recordings are only on the camera's SD card, and this camera doesn't share those";
    } else if (view === null || document.fullscreenElement !== view) {
      idleText.textContent = pickText;
    } else if (view.querySelector("[data-overlay-along]") === null) {
      // Full screen leaves the table out
      idleText.textContent = "Pick a time on the timeline";
    } else {
      // On a touch screen it leaves the timeline out too, until a tap
      idleText.textContent = "Tap for the timeline, then pick a time on it";
    }
  };

  const cameraOnlyKey = find("div", "timeline-legend-camera");
  const keyButton = find("gw-button", "timeline-key-button");

  // What the timeline's colours mean, from the ? beside its zoom
  controlIcon(keyButton, phQuestionMark);
  keyButton?.setAttribute("size", "small");
  helpToggle(find("gw-popover", "timeline-key"), keyButton);

  // ‹ and › step along the day, as the camera panel's presets scroll
  controlIcon(timelineEarlier, phCaretLeft);
  controlIcon(timelineLater, phCaretRight);

  for (const step of [timelineEarlier, timelineLater]) {
    step?.setAttribute("appearance", "filled");
  }

  const timeline =
    timelineFrame === null ||
    timelineTrack === null ||
    timelineDay === null ||
    timelineSpans === null ||
    timelineLabels === null ||
    timelinePlayhead === null ||
    timelineHover === null ||
    timelineClip === null ||
    timelineTicks === null ||
    timelineEarlier === null ||
    timelineLater === null
      ? undefined
      : timelineFor(
          {
            frame: timelineFrame,
            track: timelineTrack,
            day: timelineDay,
            spans: timelineSpans,
            labels: timelineLabels,
            playhead: timelinePlayhead,
            hover: timelineHover,
            clip: timelineClip,
            ticks: timelineTicks,
            earlier: timelineEarlier,
            later: timelineLater,
          },
          {
            // While it's dragged, the video follows within the recording
            // playing, where that part has loaded; it plays from wherever
            // it lands
            onScrub: (second) => {
              const playing = player?.clip();

              if (playing === undefined || !onTimeline(playing)) return;

              const into = second - secondOfDay(playing.begin);

              if (
                into >= 0 &&
                second < secondOfDay(playing.end) &&
                player?.loaded(into) === true
              ) {
                player.seek(into);
              }
            },
            // A click plays every camera from there, snapped to the nearest
            // recording; in the recording already playing, it seeks. Any
            // click clears the last one's note
            onPick: (second) => {
              const at = (recording: Recording) =>
                secondOfDay(recording.begin) <= second &&
                secondOfDay(recording.end) > second;

              hideNote();

              // A clip only on the camera doesn't skip on to a later recording
              if (!recordings.some(at) && listed.some(at)) {
                showNote(
                  "That clip is only on the camera's SD card, and this camera doesn't share those. Kestrel's own recordings of it play as usual",
                );

                return;
              }

              const hit = recordingAt(second);

              if (hit === undefined) return;

              const from = Math.max(second - secondOfDay(hit.begin), 0);
              const playing = player?.clip();

              if (
                playing !== undefined &&
                playing.camera === hit.camera &&
                playing.begin === hit.begin
              ) {
                player?.seek(from);
                player?.resume();
              } else {
                playClip(hit, from);
              }
            },
            // With Events only, a click goes to the nearest event, as only
            // those play; else to the nearest recording
            targets: () => {
              if (!eventsOnly) return undefined;

              const dayStart = toSeconds(`${day}T00:00:00`);

              return spans.map((span) => ({
                start: span.start - dayStart,
                end: span.end - dayStart,
              }));
            },
            onZoom: (seconds) => showTimelineZoom(seconds),
          },
        );

  const spanOf = (recording: Recording): TimelineSpan => {
    const reason =
      recording.reasons.find((found) => found !== "normal") ?? "normal";

    return {
      start: secondOfDay(recording.begin),
      end: secondOfDay(recording.end),
      tone: reasonTones[reason],
      title: `${clock(recording.begin)} to ${clock(recording.end)}, ${recording.reasons.join(", ")}${recording.playable === false ? ", only on the camera's SD card, which it doesn't share" : ""}`,
      muted: recording.playable === false,
    };
  };

  /** What a camera saw on the picked day, as marks over its track. */
  const marksOf = (id: CameraId): ReadonlyArray<TimelineSpan> => {
    const dayStart = toSeconds(`${day}T00:00:00`);

    return sightings
      .filter((sighting) => sighting.camera === id)
      .map((sighting) => {
        const start = Math.max(sighting.start - dayStart, 0);
        const end = Math.min(sighting.end - dayStart, daySeconds);

        return {
          start,
          end,
          tone: eventTones[sighting.kind],
          title: `${sighting.kind}, ${clockOf(start)} to ${clockOf(end)}`,
        };
      });
  };

  const showPlayhead = () => {
    const clip = player?.clip();
    const offset = player?.offset();

    timeline?.playhead(
      clip !== undefined && offset !== undefined && onTimeline(clip)
        ? secondOfDay(clip.begin) + offset
        : undefined,
    );
  };

  // The clip: Cut marks its start, then its end, which saves it. The fields
  // show it and can be typed in, and Download clip saves it again

  /** A clip field's time as `HH:MM:SS`, taking `9:05` or `21:05:30`; empty when it isn't a time. */
  const fieldClock = (field: HTMLElementTagNameMap["gw-input"]) => {
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(field.value.trim());

    const [hours = 0, minutes = 0, rest = 0] = (match?.slice(1) ?? []).map(
      (part) => Number(part ?? 0),
    );

    const valid = match !== null && hours < 24 && minutes < 60 && rest < 60;

    field.error = valid || field.value === "" ? "" : "Use HH:MM:SS";

    return valid
      ? [hours, minutes, rest]
          .map((part) => String(part).padStart(2, "0"))
          .join(":")
      : "";
  };

  /** The clip the fields give, on the picked day, if they make one. */
  const markedClip = (): Clip | undefined => {
    if (clipFrom === null || clipTo === null) return undefined;

    const from = fieldClock(clipFrom);
    const to = fieldClock(clipTo);
    const begin = `${day}T${from}`;
    const end = `${day}T${to}`;

    return from !== "" && to !== "" && end > begin
      ? { camera, begin, end }
      : undefined;
  };

  const showClip = () => {
    const clip = markedClip();

    if (clipDownload !== null) {
      clipDownload.disabled = clip === undefined;

      if (clip === undefined) clipDownload.removeAttribute("href");
      else clipDownload.setAttribute("href", clipUrl(clip, true));
    }

    timeline?.clip(
      clip === undefined ? undefined : secondOfDay(clip.begin),
      clip === undefined ? undefined : secondOfDay(clip.end),
    );
  };

  for (const field of [clipFrom, clipTo]) {
    field?.addEventListener("input", showClip);
  }

  cutButton?.addEventListener("click", () => {
    const time = player?.time();

    if (time === undefined || clipFrom === null || clipTo === null) return;

    // First press: the clip starts here. Second: it ends here, and saves
    if (cutButton.pressed) {
      clipTo.value = clock(time);
      showClip();

      const clip = markedClip();

      if (clip !== undefined) save(clipUrl(clip, true));
    } else {
      clipFrom.value = clock(time);
      clipTo.value = "";
      showClip();
    }

    cutButton.pressed = !cutButton.pressed;
  });

  // The controls

  // Play and Pause lead
  const setIcon = playerIcons(playButton);

  setIcon(playButton, icons.play);
  setIcon(stopButton, icons.stop);
  setIcon(frameButton, icons.frame);
  setIcon(previousButton, icons.previous);
  setIcon(nextButton, icons.next);
  setIcon(nextEventButton, icons.nextEvent);
  // Labelled, in the timeline's foot, as it changes what the timeline plays
  eventsButton?.setAttribute("icon", icons.eventsOnly);
  setIcon(cutButton, icons.cut);
  setIcon(captureButton, icons.capture);
  setIcon(downloadButton, icons.download);

  // An upright phone's rows have no place for Stop, so only there it's in More
  const upright = matchMedia("(orientation: portrait) and (width < 40rem)");

  const placeStop = () => {
    stopButton?.toggleAttribute("data-overflow", upright.matches);
    // The bar reads what's in More only as its controls change
    stopButton?.before(stopButton);
  };

  upright.addEventListener("change", placeStop);
  placeStop();
  setIcon(zoomOutButton, icons.zoomOut);
  setIcon(zoomInButton, icons.zoomIn);
  setIcon(previousDay, phCaretLeft, "Previous day");
  setIcon(nextDay, phCaretRight, "Next day");
  // Plain on the day picker's own track, small to sit inside it
  previousDay?.setAttribute("size", "small");
  nextDay?.setAttribute("size", "small");

  /** Shows what's playing, or the idle screen, on the controls. */
  showState = () => {
    const clip = player?.clip();
    const idle = clip === undefined;
    const playing = player !== undefined && !player.paused() && !idle;

    stage?.toggleAttribute("data-idle", idle);

    if (playButton !== null) {
      setIcon(
        playButton,
        playing ? icons.pause : icons.play,
        playing ? "Pause (K)" : "Play (K)",
      );
      playButton.disabled = idle && recordings.length === 0;
    }

    for (const button of [
      stopButton,
      frameButton,
      previousButton,
      nextButton,
      cutButton,
      captureButton,
      downloadButton,
    ]) {
      if (button !== null) button.disabled = idle;
    }

    if (cutButton !== null && idle) cutButton.pressed = false;

    // The events are there to skip to from the start, with nothing playing
    if (nextEventButton !== null) nextEventButton.disabled = spans.length === 0;

    if (downloadButton !== null) {
      if (clip === undefined) downloadButton.removeAttribute("href");
      else downloadButton.setAttribute("href", clipUrl(clip, true));
    }

    if (idle && playerClock !== null) playerClock.textContent = "--:--:--";
  };

  playClip = (clip, from, autoplay = true) => {
    if (player === undefined) return;

    hideNote();

    void player.play(clip, from, autoplay).then(() => keepPosition(true));
    showState();
  };

  const togglePlay = () => {
    if (player === undefined) return;

    const first = recordings[0];

    if (player.clip() === undefined) {
      // Events only starts at the day's first event
      const firstEvent = eventsOnly ? spans[0] : undefined;

      if (firstEvent !== undefined) playFrom(firstEvent.start);
      else if (first !== undefined) playClip(first);
    } else if (player.paused()) {
      player.resume();
    } else {
      player.pause();
    }
  };

  playButton?.addEventListener("click", togglePlay);

  stopButton?.addEventListener("click", () => {
    player?.stop();
    keepPosition(true);
    showState();
    showPlayhead();
  });

  frameButton?.addEventListener("click", () => player?.step(frameSeconds));

  /**
   * The next recording to start on any playing camera, or the one before
   * the recording keeping the time, as the recorder's client skips.
   */
  const skip = (step: -1 | 1) => {
    const clip = player?.clip();
    const offset = player?.offset();

    if (clip === undefined || offset === undefined) return;

    const target =
      step === 1
        ? nextMoment(tracks, toSeconds(clip.begin) + offset)
        : previousMoment(tracks, toSeconds(clip.begin));

    const hit = recordings.find(
      (recording) => toSeconds(recording.begin) === target,
    );

    if (hit !== undefined) playClip(hit);
  };

  previousButton?.addEventListener("click", () => skip(-1));
  nextButton?.addEventListener("click", () => skip(1));

  /** The recorder second the playhead is at, if anything's loaded. */
  const playhead = () => {
    const clip = player?.clip();
    const offset = player?.offset();

    return clip === undefined || offset === undefined
      ? undefined
      : toSeconds(clip.begin) + offset;
  };

  /** Plays every camera from a recorder second: a seek within what's playing, else the recording there. */
  const playFrom = (at: number) => {
    const clip = player?.clip();

    skipping = { to: at, since: Date.now() };

    if (
      clip !== undefined &&
      toSeconds(clip.begin) <= at &&
      at < toSeconds(clip.end)
    ) {
      player?.seek(at - toSeconds(clip.begin));
      player?.resume();

      return;
    }

    const hit =
      recordings.find(
        (recording) =>
          toSeconds(recording.begin) <= at && at < toSeconds(recording.end),
      ) ?? recordings.find((recording) => toSeconds(recording.begin) > at);

    if (hit !== undefined) {
      playClip(hit, Math.max(at - toSeconds(hit.begin), 0));
    }
  };

  /** On to the next event, or back to this one's start or the one before, from a little ahead of it. */
  const skipEvent = (step: -1 | 1) => {
    const at = playhead() ?? -Infinity;
    const span = step === 1 ? nextSpan(spans, at) : previousSpan(spans, at);

    if (span !== undefined) playFrom(span.start);
  };

  /**
   * With Events only, playing past an event goes on to the next, and after
   * the day's last it stops. A skip on its way is left to get there.
   */
  const followEvents = () => {
    const at = playhead();

    if (!eventsOnly || at === undefined || player?.paused() !== false) return;

    if (skipping !== undefined) {
      const arrived = Math.abs(at - skipping.to) < 2;

      // A load that never comes is given up on
      if (!arrived && Date.now() - skipping.since < 10_000) return;

      skipping = undefined;
    }

    if (spans.length === 0 || spanAt(spans, at) !== undefined) return;

    const next = nextSpan(spans, at);

    if (next === undefined) player.pause();
    else playFrom(next.start);
  };

  const setEventsOnly = (on: boolean) => {
    eventsOnly = on;
    keep(storageKey, { eventsOnly });

    if (eventsButton !== null) eventsButton.pressed = on;

    showZoomMenu();
    followEvents();
  };

  nextEventButton?.addEventListener("click", () => skipEvent(1));
  eventsButton?.addEventListener("click", () => setEventsOnly(!eventsOnly));

  if (eventsButton !== null) eventsButton.pressed = eventsOnly;

  /** Plays at the speed and quality picked, and shows both. */
  const showPicks = () => {
    // The group carries them over to the next recording played, and to the
    // reload a change of view brings
    player?.pick({ speed: Number(speed), quality });
    showState();

    if (qualityMenu !== null) {
      qualityMenu.label = qualityLabel(quality);
      qualityMenu.items = qualityItems(quality, qualityDescriptions);
    }

    // The menu's trigger shows the speed, and its list ticks a preset, or
    // Custom, named for any other. The field shows the speed, unless it's
    // being typed in
    const preset = speeds.includes(speed);

    if (speedMenu !== null) {
      speedMenu.label = speedLabel(speed);
      speedMenu.items = [
        ...speeds.map((value) => ({
          value,
          label: speedLabel(value),
          checked: value === speed,
        })),
        {
          value: customSpeed,
          label: preset ? "Custom…" : `Custom (${speedLabel(speed)})…`,
          checked: !preset,
          separator: true,
        },
      ];
    }

    if (speedOther !== null && !speedOther.matches(":focus-within")) {
      speedOther.value = speed;
    }
  };

  const setSpeed = (next: string) => {
    speed = next;
    keep(storageKey, { speed });
    showPicks();
  };

  const setQuality = (next: Quality) => {
    quality = next;
    keep(storageKey, { quality });
    showPicks();
  };

  if (qualityMenu !== null) {
    qualityMenu.setAttribute("icon", phHighDefinition);
    qualityMenu.setAttribute("aria-keyshortcuts", "q");
    on(qualityMenu, "select", (event) => {
      if (isQuality(event.detail.value)) setQuality(event.detail.value);
    });
  }

  if (speedMenu !== null) {
    speedMenu.setAttribute("icon", phGauge);
    // Custom opens its field, under the menu's trigger
    on(speedMenu, "select", (event) => {
      if (event.detail.value === customSpeed) speedCustom?.show(speedMenu);
      else setSpeed(event.detail.value);
    });
  }

  // Closed with no other speed typed, the toggle goes back to the speed
  // playing
  speedCustom?.addEventListener("close", () => {
    if (speedOther !== null) speedOther.value = speed;

    showPicks();
  });

  // A speed in range takes effect as it's typed. One out of range is pulled
  // into it on leaving the field, rather than shown as an error line
  speedOther?.addEventListener("input", () => {
    const typed = Number(speedOther.value);

    if (speedOther.value !== "" && isSpeed(typed)) setSpeed(String(typed));
  });

  speedOther?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") speedCustom?.close();
  });

  speedOther?.addEventListener("focusout", () => {
    const typed = Number(speedOther.value);

    if (speedOther.value === "" || isSpeed(typed)) return;

    const held = String(
      Number.isFinite(typed) ? Math.min(Math.max(typed, slowest), fastest) : 1,
    );

    speedOther.value = held;
    setSpeed(held);
  });

  showPicks();

  /** A camera's recording at `time`, loaded from its full stream, if it comes. */
  const fullFrame = (cameraShown: string, time: string) =>
    new Promise<HTMLVideoElement | undefined>((resolve) => {
      const video = element("video");

      const settle = (loaded: boolean) => {
        clearTimeout(timer);
        resolve(loaded ? video : undefined);
      };

      const timer = setTimeout(() => settle(false), 20_000);

      video.muted = true;
      video.preload = "auto";
      video.addEventListener("loadeddata", () => settle(true), { once: true });
      video.addEventListener("error", () => settle(false), { once: true });
      video.src = clipUrl({
        camera: cameraShown,
        begin: time,
        end: fromSeconds(toSeconds(time) + 2),
      });
    });

  captureButton?.addEventListener("click", () => {
    const time = player?.time();
    const clip = player?.clip();

    // The picked camera's picture, or the one keeping the time when the
    // picked one has nothing then
    const shot =
      player?.lead()?.readyState === undefined ||
      player.lead()?.readyState === 0
        ? player?.video()
        : player.lead();

    if (shot === undefined || time === undefined || clip === undefined) return;

    const figure = shot.closest("figure");
    const cameraShown = figure?.dataset.camera ?? clip.camera;
    const small = player?.playing().stream === "sub";

    const saveStill = async () => {
      // A still is full quality, whatever's playing
      const full = small ? await fullFrame(cameraShown, time) : undefined;
      const source = full ?? shot;
      const canvas = element("canvas");

      canvas.width = source.videoWidth;
      canvas.height = source.videoHeight;
      canvas.getContext("2d")?.drawImage(source, 0, 0);

      if (full !== undefined) {
        full.removeAttribute("src");
        full.load();
      } else if (small) {
        showNote(
          "The full picture didn't come, so the still is the small one.",
        );
      }

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/jpeg", 0.92);
      });

      if (blob === null) return;

      const href = URL.createObjectURL(blob);

      save(href, `${fileName(cameraShown)}_${time.replaceAll(":", "-")}.jpg`);
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    };

    // Pending while the still's made, still taking another press
    void captureButton?.waitFor(saveStill());
  });

  // The zoom, as on the Live page, but only for this visit: each camera's
  // starts whole next time
  const views = new Map<string, PictureView>();

  const zoomTileOf = (tile: GroupTile): ZoomTile => ({
    id: tile.camera,
    figure: tile.figure,
    parts: [tile.video],
    // A squeezed sub stream's picture is stretched to fill its tile
    size: () =>
      tile.figure.hasAttribute("data-squeezed")
        ? tile.figure.getBoundingClientRect()
        : { width: tile.video.videoWidth, height: tile.video.videoHeight },
  });

  const zoom = pictureZoom({
    tiles: () => (player?.tiles() ?? []).map(zoomTileOf),
    picked: () => {
      const tile = player?.tiles().find((each) => each.camera === camera);

      return tile === undefined ? undefined : zoomTileOf(tile);
    },
    views: () => views,
    zoomOut: zoomOutButton,
    zoomFit: zoomFitButton,
    zoomIn: zoomInButton,
    fit: fitToggle,
  });

  /** Shows the picked camera alone, or every ticked camera again, as Live does. */
  const setAlone = (on: boolean) => {
    const next = on && ticked.length > 1;

    if (next === alone) return;

    alone = next;
    player?.solo(alone);
    showPicks();
    zoom.show();
    showState();
  };

  /** The View menu, as Live's: only with several cameras to tile. */
  const showView = () => {
    if (viewMenu === null) return;

    viewMenu.hidden = ticked.length < 2;
    viewMenu.items = tilingItems(smart ? "smart" : "fixed");
  };

  const setTiling = (next: TilingMode) => {
    smart = next === "smart";
    keep(storageKey, { tiling: next });
    player?.tile(smart);
    zoom.show();
    showView();
  };

  viewMenu?.setAttribute("icon", phSquaresFour);

  if (viewMenu !== null) {
    on(viewMenu, "select", (event) => {
      const chosen = tilingOf(event.detail.value);

      if (chosen !== undefined) setTiling(chosen);
    });
  }

  player?.tile(smart);

  // Smart tiling follows the space the cameras have, as the window's size
  // changes or they go full screen
  if (screen !== null) {
    new ResizeObserver(() => {
      if (!smart) return;

      player?.tile(smart);
      zoom.show();
    }).observe(screen);
  }

  /** Picks the camera `step` along the ticked ones, alone or not. */
  const stepCamera = (step: -1 | 1) => {
    const index = ticked.indexOf(camera);
    const next = ticked[(index + step + ticked.length) % ticked.length];

    if (ticked.length > 1 && next !== undefined) pickCamera(next);
  };

  // A press that doesn't move plays or pauses; a drag moves a zoomed picture.
  // A double click's second press doesn't, and the double click puts back
  // what its first did
  let press:
    | { x: number; y: number; moved: boolean; tile: CameraId | undefined }
    | undefined;

  let lastPress = 0;
  let pressToggled = false;
  /** The camera whose tile the last press was on, for a double click. */
  let pressedCamera: CameraId | undefined;

  /**
   * The camera whose tile an event is on. Only for a press: once the screen
   * captures the pointer, what follows is the screen's, not the tile's.
   */
  const tileCamera = (event: Event) => {
    const tile = event
      .composedPath()
      .find(
        (target) =>
          target instanceof HTMLElement && target.matches(".player-tile"),
      );

    return tile instanceof HTMLElement ? tile.dataset.camera : undefined;
  };

  screen?.addEventListener("pointerdown", (event) => {
    press = {
      x: event.clientX,
      y: event.clientY,
      moved: false,
      tile: tileCamera(event),
    };

    pressedCamera = press.tile;
    screen.setPointerCapture(event.pointerId);
  });

  screen?.addEventListener("pointermove", (event) => {
    if (press === undefined) return;

    const x = event.clientX - press.x;
    const y = event.clientY - press.y;

    if (Math.hypot(x, y) > 4) press.moved = true;
  });

  // Where Groundwork puts the timeline over the picture, a finger or a pen only
  // shows and hides the controls
  const forControls = (event: PointerEvent) =>
    event.pointerType !== "mouse" &&
    event.pointerType !== "" &&
    Boolean(view?.querySelector("[data-overlay-along]"));

  screen?.addEventListener("pointerup", (event) => {
    const second = event.timeStamp - lastPress < doublePress;

    lastPress = event.timeStamp;

    // Groundwork marks the taps it took, and a hold isn't to play, pause or
    // pick either
    const taken = event.defaultPrevented || forControls(event);

    // A press on another camera's tile picks that camera instead, as on Live
    const other =
      !taken &&
      press !== undefined &&
      !press.moved &&
      !alone &&
      press.tile !== undefined &&
      press.tile !== camera
        ? press.tile
        : undefined;

    // A tap leaves nothing for the double tap after it to put back
    if (taken) pressToggled = false;
    else if (!second) {
      pressToggled = press !== undefined && !press.moved && other === undefined;

      if (pressToggled) togglePlay();
      else if (other !== undefined) pickCamera(other);
    }

    press = undefined;
  });

  // A held finger's click would still reach its tile, which picks its camera
  screen?.addEventListener(
    "click",
    (event) => {
      if (forControls(event)) event.stopPropagation();
    },
    true,
  );

  screen?.addEventListener("pointercancel", () => {
    press = undefined;
  });

  // With several cameras, a double click shows the one clicked alone, and
  // back, as on Live; with one, it goes full screen
  screen?.addEventListener("dblclick", (event) => {
    if (pressToggled) {
      pressToggled = false;
      togglePlay();
    }

    if (ticked.length < 2) {
      fullscreenButton?.click();

      return;
    }

    // The pointer's captured by the screen, so the double click is its
    // own; the press says which tile it was on
    const clicked = pressedCamera ?? tileCamera(event);

    if (clicked !== undefined && clicked !== camera) pickCamera(clicked);

    setAlone(!alone);
  });

  // The video, its controls and the timeline go full screen together. The
  // picture's size changes, so the pan's reach does too
  fullscreenToggle(fullscreenButton, view, () =>
    requestAnimationFrame(() => {
      zoom.show();
      showIdleText();
    }),
  );

  zoom.show();

  showTime = () => {
    const time = player?.time();

    if (playerClock !== null && time !== undefined) {
      playerClock.textContent = timeFormat.format(localDate(time));
    }

    showPlayhead();
    keepPosition();
    followEvents();
  };

  // The timeline's zoom, joined in one group: a step out or in either side
  // of a menu that names how much it shows and holds the presets. A pinch,
  // or Ctrl and the wheel, zoom it too, and the menu follows
  controlIcon(timelineZoomOut, phMagnifyingGlassMinus);
  controlIcon(timelineZoomIn, phMagnifyingGlassPlus);
  timelineZoomOut?.setAttribute("size", "small");
  timelineZoomIn?.setAttribute("size", "small");
  timelineZoomOut?.addEventListener("click", () => timeline?.zoomBy(1 / 4));
  timelineZoomIn?.addEventListener("click", () => timeline?.zoomBy(4));

  if (timelinePresets !== null) {
    on(timelinePresets, "select", (event) =>
      timeline?.zoom(Number(event.detail.value)),
    );
    on(timelinePresets, "check", (event) => {
      if (event.detail.value === "events") setEventsOnly(event.detail.checked);
    });
  }

  // Events only gives up its own button to the zoom's menu when the foot
  // can't hold the day, the toggle and the zoom on one line
  if (timelineFoot !== null && eventsButton !== null) {
    const fitFoot = () => {
      const wasTight = timelineFoot.hasAttribute("data-tight");

      // Measured with the toggle shown: wrapped onto a second line, or
      // spilling out, it doesn't fit
      timelineFoot.removeAttribute("data-tight");

      const tops = [...timelineFoot.children].map(
        (child) => child.getBoundingClientRect().top,
      );

      const tight =
        timelineFoot.scrollWidth > timelineFoot.clientWidth + 1 ||
        Math.max(...tops) - Math.min(...tops) > 4;

      timelineFoot.toggleAttribute("data-tight", tight);

      if (tight !== wasTight) showZoomMenu();
    };

    new ResizeObserver(fitFoot).observe(timelineFoot);
    fitFoot();
  }

  showTimelineZoom(saved.timelineZoom);
  timeline?.zoom(saved.timelineZoom);

  // The day and cameras, the month's recorded days, and the day's table

  /** The table's columns, with each recording's camera when several play. */
  const showColumns = () => {
    if (table === null) return;

    table.columns = [
      actionsColumn((clip) => {
        playClip(clip);
        stage?.scrollIntoView({ behavior: "smooth", block: "start" });
        // The keys then work the player, not the row's button
        stage?.focus({ preventScroll: true, focusVisible: false });
      }),
      ...(ticked.length > 1 ? [{ id: "cameraLabel", header: "Camera" }] : []),
      { id: "begin", header: "Start" },
      { id: "end", header: "End" },
      { id: "length", header: "Length", sortable: false },
      { id: "reasons", header: "Why", cell: reasonChips, wide: true },
      { id: "where", header: "Where" },
      {
        id: "bytes",
        header: "Size",
        numeric: true,
        cell: (row: TableRow) => String(row.size),
      },
    ];
  };

  showColumns();

  /** A camera's recordings on a day. */
  const recordingsOn = (id: CameraId, date: string) =>
    call((api) =>
      api.cameras.recordings({ params: cameraParts(id), query: { date } }),
    );

  /** What every camera saw on a day, from the day's events; none if they can't be read. */
  const sightingsOn = async (date: string) => {
    const events = await call((api) =>
      api.events.recent({ query: { date } }),
    ).catch(() => []);

    return sightingsOf(
      events
        .flatMap((event) =>
          event.camera !== null && isSightKind(event.kind)
            ? [
                {
                  camera: event.camera,
                  kind: event.kind,
                  active: event.active,
                  time: eventTime(event),
                },
              ]
            : [],
        )
        .toSorted((a, b) => a.time.localeCompare(b.time)),
    );
  };

  /** Each playing camera's recordings on the picked day, into the players, the timeline and the table. */
  const showRecordings = async () => {
    if (day === "") return;

    const date = day;

    // One camera's list that can't be read shows as nothing recorded, rather
    // than holding the others, or a camera just added, loading
    const [lists, seen] = await Promise.all([
      Promise.all(
        ticked.map((id) =>
          recordingsOn(id, date)
            .catch((): ReadonlyArray<Recording> => [])
            .then((list) => ({
              camera: id,
              recordings: list.toSorted((a, b) =>
                a.begin.localeCompare(b.begin),
              ),
            })),
        ),
      ),
      sightingsOn(date),
    ]);

    // A later pick has moved on
    if (date !== day) return;

    sightings = seen;

    // What can't be played is listed and drawn, but never played
    tracks = lists.map((track) => ({
      camera: track.camera,
      recordings: track.recordings.filter(
        (recording) => recording.playable !== false,
      ),
    }));

    recordings = tracks
      .flatMap((track) => track.recordings)
      .toSorted((a, b) => a.begin.localeCompare(b.begin));

    spans = eventSpans(
      tracks,
      sightings.filter((sighting) => ticked.includes(sighting.camera)),
    );

    showColumns();

    listed = lists
      .flatMap((track) => track.recordings)
      .toSorted((a, b) => a.begin.localeCompare(b.begin));

    if (table !== null) table.rows = listed.map(recordingRow);

    showIdleText();

    if (cameraOnlyKey !== null) {
      cameraOnlyKey.hidden = !listed.some(
        (recording) => recording.playable === false,
      );
    }

    player?.setCameras(tracks, camera, opening ? ticked : []);

    // The clock carries on into another day where that has recordings after
    // it. Where it hasn't, the day left would stay on the picture
    const clip = player?.clip();

    if (
      clip !== undefined &&
      (clip.end.slice(0, 10) < day || clip.begin.slice(0, 10) > day)
    ) {
      player?.stop();
      hideNote();
    }

    showView();
    timeline?.show(
      lists.map((track) => ({
        label: cameraLabel(track.camera),
        spans: track.recordings.map(spanOf),
        marks: marksOf(track.camera),
      })),
    );
    showPicks();
    zoom.show();
    showPlayhead();
    showClip();
    showState();
  };

  /** The address for a day, on the cameras playing, with `lead` picked; or none. */
  const searchFor = (date: string, lead = camera): RecordingsSearch =>
    lead === ""
      ? { cameras: [], date }
      : {
          camera: lead,
          ...(ticked.length > 1 && { cameras: ticked }),
          date,
        };

  /**
   * Asks the address for cameras and a day, today left out, so the address
   * doesn't hold on to it once it has passed.
   */
  const ask = ({ date, ...search }: RecordingsSearch) =>
    options.onPick(date === lastDay ? search : { ...search, date });

  /** Asks the address for the picked day, on these cameras. */
  const pick = (date: string) => ask(searchFor(date));

  /** The days with recordings on any camera in a month, such as `2026-11`. */
  const recordedDaysIn = async (month: string) =>
    (
      await call((api) => api.recordings.days({ query: { month } })).catch(
        () => [],
      )
    ).map((recorded) => recorded.date);

  // The calendar's days with recordings, kept as months are browsed
  const markedDays = new Set<string>();

  const markDays = (days: ReadonlyArray<string>) => {
    for (const recorded of days) markedDays.add(recorded);

    if (dayPicker !== null) dayPicker.marked = [...markedDays];
  };

  /** The cameras with recordings on the day shown, once known. */
  let recordedCameras: ReadonlySet<CameraId> | undefined;

  /** The camera picker, with cameras that recorded nothing that day greyed out. */
  const showCameras = () => {
    if (cameraSelect === null) return;

    cameraSelect.options = cameras.map((each) => {
      const empty =
        recordedCameras !== undefined && !recordedCameras.has(each.id);

      return {
        value: each.id,
        label: cameraLabel(each.id),
        ...(empty && {
          description: "Nothing recorded this day",
          disabled: true,
        }),
      };
    });

    cameraSelect.values = [...ticked];
  };

  /** Finds which cameras recorded on a day: a quick search of each. */
  const findRecordedCameras = async (date: string) => {
    const found = await Promise.all(
      cameras.map((each) =>
        recordingsOn(each.id, date)
          .then((list) => (list.length > 0 ? [each.id] : []))
          // Unknown, so left to pick
          .catch(() => [each.id]),
      ),
    );

    // A later pick has moved on
    if (date !== day) return;

    recordedCameras = new Set(found.flat());
    showCameras();
  };

  /** Where a camera comes in the picker, so ticked ones play in that order. */
  const placeOf = (id: CameraId) => cameras.findIndex((each) => each.id === id);

  const inOrder = (ids: ReadonlyArray<CameraId>) =>
    ids.toSorted((a, b) => placeOf(a) - placeOf(b));

  /** The same cameras, in any order. */
  const sameCameras = (
    a: ReadonlyArray<CameraId>,
    b: ReadonlyArray<CameraId>,
  ) => a.length === b.length && a.every((id) => b.includes(id));

  /** Recordings stop at the last day, so there's no day after it to go to. */
  const showLastDay = () => {
    if (dayPicker !== null) dayPicker.max = lastDay;

    if (nextDay !== null) nextDay.disabled = lastDay !== "" && day >= lastDay;
  };

  /** Shows cameras and a day: the month's recorded days and the day's recordings. */
  const show = async (picked: {
    camera: CameraId;
    cameras: ReadonlyArray<CameraId>;
    date: string;
  }) => {
    // Other cameras ticked show them all
    if (!sameCameras(picked.cameras, ticked)) {
      alone = false;
      player?.solo(false);
    }

    const before = ticked;
    const sameDay = picked.date === day;

    camera = picked.camera;
    ticked = picked.cameras;
    day = picked.date;
    keep(storageKey, { camera, cameras: [...ticked] });

    // On the same day, the cameras ticked show at once, those just added
    // shimmering on the player and the timeline until their recordings come,
    // and those unticked go
    const added = ticked.filter((id) => !before.includes(id));

    if (sameDay && !sameCameras(before, ticked)) {
      player?.setCameras(
        ticked.map(
          (id) =>
            tracks.find((track) => track.camera === id) ?? {
              camera: id,
              recordings: [],
            },
        ),
        camera,
        added,
      );
      timeline?.show(
        ticked.map((id) => ({
          label: cameraLabel(id),
          spans: listed
            .filter((recording) => recording.camera === id)
            .map(spanOf),
          marks: marksOf(id),
          loading: added.includes(id),
        })),
      );
      showView();
      zoom.show();
      showState();
    } else if (opening) {
      player?.setCameras(
        ticked.map((id) => ({ camera: id, recordings: [] })),
        camera,
        ticked,
      );
    }

    if (cameraSelect !== null) cameraSelect.values = [...ticked];

    if (dayPicker !== null) dayPicker.value = day;

    showLastDay();

    // The recordings don't wait on the month's days
    const shown = showRecordings();
    markDays(await recordedDaysIn(day.slice(0, 7)));
    void findRecordedCameras(day);
    await shown;
  };

  /** The day `by` days from the picked one. */
  const shiftDay = (by: number) => {
    const date = localDate(day);

    date.setDate(date.getDate() + by);

    return isoDay(date);
  };

  if (dayPicker !== null) {
    // In the browser's own language, as the page's other dates are, rather
    // than the page's plain "en", which reads as US English
    dayPicker.locale = navigator.languages[0] ?? "";

    on(dayPicker, "change", () => {
      if (dayPicker.value !== "") pick(dayPicker.value);
    });

    // Another month in the calendar marks its days with recordings too
    on(dayPicker, "month", (event) => {
      void recordedDaysIn(event.detail.month).then(markDays);
    });
  }

  previousDay?.addEventListener("click", () => {
    if (day !== "") pick(shiftDay(-1));
  });

  nextDay?.addEventListener("click", () => {
    if (day !== "") pick(shiftDay(1));
  });

  // Ticking cameras plays them together; the picked one stays picked while
  // it's ticked. The layouts stop at four, so a fifth unticks the first
  // ticked. Clear, or unticking the last, leaves none
  if (cameraSelect !== null) {
    cameraSelect.multiple = true;

    // Ctrl, Alt or Cmd with a click or Enter picks that camera alone, the
    // rest unticked, as a file list's own picking goes
    let alonePick = false;

    for (const type of ["pointerdown", "keydown"] as const) {
      cameraSelect.addEventListener(
        type,
        (event) => {
          alonePick = event.ctrlKey || event.altKey || event.metaKey;
        },
        true,
      );
    }

    on(cameraSelect, "change", () => {
      const toggled = [
        ...cameraSelect.values.filter((value) => !ticked.includes(value)),
        ...ticked.filter((value) => !cameraSelect.values.includes(value)),
      ];

      const only = alonePick && toggled.length === 1 ? toggled[0] : undefined;

      alonePick = false;

      if (only !== undefined && placeOf(only) !== -1) {
        cameraSelect.close();
        ask({ camera: only, date: day });

        return;
      }

      const picks = cameraSelect.values
        .filter((value) => placeOf(value) !== -1)
        .slice(-mostCameras);

      if (picks.length === 0) {
        ask({ cameras: [], date: day });

        return;
      }

      ask({
        camera: picks.includes(camera) ? camera : (picks[0] ?? camera),
        ...(picks.length > 1 && { cameras: inOrder(picks) }),
        date: day,
      });
    });
  }

  pickCamera = (picked) => ask(searchFor(day, picked));

  /** Shows what the address asks for, filling in what it leaves out. */
  const follow = async (search: RecordingsSearch) => {
    const known = (id: CameraId | undefined): id is CameraId =>
      id !== undefined && placeOf(id) !== -1;

    // An address with no cameras at all, as Clear leaves, plays none
    if (search.camera === undefined && search.cameras?.length === 0) {
      const date = search.date ?? lastDay;

      if (date !== day || ticked.length > 0) {
        await show({ camera: "", cameras: [], date });
      }

      return;
    }

    // The cameras last shown, or before any have been, the kept ones
    const last = day === "" ? saved : { camera, cameras: ticked };

    // The address's camera, or the last one, or the first with recordings
    const lead = [search.camera, last.camera].find(known) ?? cameras[0]?.id;

    if (lead === undefined) return;

    // The address's cameras, or the last ones when it names none, or the
    // picked one alone; always with the picked one, and only cameras there are
    const asked =
      search.cameras ??
      (search.camera === undefined ? last.cameras : undefined) ??
      [];

    const set = inOrder(
      [...new Set([lead, ...asked])].filter(known).slice(0, mostCameras),
    );

    const wanted = {
      camera: lead,
      cameras: set,
      date: search.date ?? lastDay,
    };

    if (wanted.date !== day || !sameCameras(wanted.cameras, ticked)) {
      opening =
        player?.clip() === undefined &&
        (search.at === undefined
          ? !resumed && saved.position !== undefined
          : search.at !== playedAt);
      await show(wanted);
    } else if (wanted.camera !== camera) {
      // Another of the same cameras picked: it moves first, with no reload
      camera = wanted.camera;
      keep(storageKey, { camera });
      player?.setCameras(tracks, camera);
      zoom.show();
      showState();
    }

    if (search.at !== undefined && search.at !== playedAt) {
      // A time to play from, such as a clip from the Events page
      playedAt = search.at;

      const hit = recordingAt(secondOfDay(search.at));

      if (hit !== undefined) {
        playClip(
          hit,
          Math.max(secondOfDay(search.at) - secondOfDay(hit.begin), 0),
        );
      }
    } else if (!resumed && player?.clip() === undefined) {
      // Back where it was last time, paused, when it's on this day
      const position = saved.position;

      const playable =
        position !== undefined &&
        recordings.some(
          (recording) =>
            recording.camera === position.camera &&
            recording.begin === position.begin,
        );

      if (position !== undefined && playable && onTimeline(position)) {
        playClip(position, position.offset, false);
      }
    }

    resumed = true;

    // Its clip shimmers by itself now, or there was none to play
    if (opening) {
      opening = false;
      player?.settle();
    }
  };

  /**
   * Moves an address with no day on to today once the day shown has passed. It
   * never stops anything playing, and in view it leaves a loaded recording be.
   */
  const moveOn = (back: boolean) => {
    if (
      !showing ||
      document.hidden ||
      asked?.date !== undefined ||
      day === "" ||
      day >= lastDay ||
      player?.paused() === false ||
      (!back && player?.clip() !== undefined)
    ) {
      return;
    }

    // Else the day left stays on the screen where today has nothing yet
    player?.stop();
    hideNote();
    void show({ camera, cameras: ticked, date: lastDay });
  };

  // Keyboard controls, as YouTube's: they work anywhere on the page but in a
  // field being typed in, and leave the arrows to the speed toggle and the
  // table when either has the focus
  const page = stage?.closest("section");

  /** Moves the playhead by `by` seconds, within the recording. */
  const seekBy = (by: number) => {
    const clip = player?.clip();
    const offset = player?.offset();

    if (clip === undefined || offset === undefined) return;

    const length = toSeconds(clip.end) - toSeconds(clip.begin);

    player?.seek(Math.min(Math.max(offset + by, 0), length - 1));
  };

  /** The preset `step` along from the nearest one to the speed now. */
  const stepSpeed = (step: -1 | 1) => {
    const now = Number(speed);
    const nearest = speeds.findIndex((preset) => Number(preset) >= now);
    const index = (nearest === -1 ? speeds.length - 1 : nearest) + step;
    const next = speeds[Math.min(Math.max(index, 0), speeds.length - 1)];

    if (next !== undefined) setSpeed(next);
  };

  /** The help's toggle, set once it's wired below. */
  let help: ReturnType<typeof helpToggle> | undefined;

  const keys = new Map<string, () => void>([
    [" ", togglePlay],
    ["k", togglePlay],
    ["ArrowLeft", () => seekBy(-5)],
    ["ArrowRight", () => seekBy(5)],
    ["Shift+ArrowLeft", () => seekBy(-30)],
    ["Shift+ArrowRight", () => seekBy(30)],
    ["j", () => seekBy(-10)],
    ["l", () => seekBy(10)],
    [".", () => frameButton?.click()],
    ["n", () => skip(1)],
    ["p", () => skip(-1)],
    ["[", () => stepSpeed(-1)],
    ["]", () => stepSpeed(1)],
    ["+", () => zoom.step(1)],
    ["=", () => zoom.step(1)],
    ["-", () => zoom.step(-1)],
    ["0", zoom.whole],
    ["z", zoom.toggleFill],
    ["f", () => fullscreenButton?.click()],
    ["c", () => cutButton?.click()],
    ["s", () => captureButton?.click()],
    ["?", () => help?.toggle()],
    // Several cameras, as on Live: the picked one alone and back, and the
    // previous or next one picked
    ["Enter", () => setAlone(!alone)],
    ["Escape", () => setAlone(false)],
    ["Backspace", () => setAlone(false)],
    ["PageUp", () => stepCamera(-1)],
    ["PageDown", () => stepCamera(1)],
    ["t", () => setTiling(smart ? "fixed" : "smart")],
    ["w", () => skipEvent(-1)],
    ["e", () => skipEvent(1)],
    ["o", () => setEventsOnly(!eventsOnly)],
    ["q", () => setQuality(nextQuality(quality))],
  ]);

  // The keys work the player while the focus is in its card, the picture,
  // its controls or the timeline, so typing elsewhere never sets one off
  document.addEventListener("keydown", (event) => {
    if (page?.hidden !== false || view === null) return;

    const key = shortcutKey(event, { within: view });
    const action = keys.get(key ?? "");

    // Enter on a control presses it, and Esc and Backspace are left alone
    // unless there's a camera alone to go back from
    const onControl = event.target !== stage && event.target !== document.body;

    if (
      action === undefined ||
      (key === "Enter" && (onControl || ticked.length < 2)) ||
      ((key === "Escape" || key === "Backspace") && !alone)
    ) {
      return;
    }

    event.preventDefault();
    action();
  });

  // Today's newest recording is still being made, as one from a camera
  // recording all the time is, so the list is read again now and then and it
  // runs on up to now, while the page shows; often, once it's caught up and
  // following on
  let refreshing = false;
  let refreshedAt = Date.now();

  setInterval(() => {
    if (
      refreshing ||
      page?.hidden !== false ||
      document.hidden ||
      day !== lastDay ||
      Date.now() - refreshedAt < (caughtUp ? followEvery : refreshEvery)
    ) {
      return;
    }

    refreshing = true;
    refreshedAt = Date.now();

    void showRecordings()
      .catch(() => undefined)
      .finally(() => {
        refreshing = false;
      });
  }, followEvery);

  // Each control's key, in its tooltip and for assistive technology
  const shortcuts: ReadonlyArray<
    readonly [HTMLElementTagNameMap["gw-button"] | null, string, string]
  > = [
    [frameButton, ".", "."],
    [previousButton, "P", "p"],
    [nextButton, "N", "n"],
    [nextEventButton, "E", "e"],
    [cutButton, "C", "c"],
    [captureButton, "S", "s"],
    [zoomOutButton, "−", "-"],
    [zoomInButton, "+", "+"],
    [helpButton, "?", "?"],
  ];

  for (const [button, shown, key] of shortcuts) {
    if (button === null) continue;

    const label = `${button.getAttribute("label") ?? ""} (${shown})`;

    setIcon(button, button.getAttribute("icon") ?? "", label);
    button.setAttribute("aria-keyshortcuts", key);
  }

  playButton?.setAttribute("aria-keyshortcuts", "Space k");
  fullscreenButton?.setAttribute("aria-keyshortcuts", "f");

  // A press anywhere in the player's card, timeline included
  const focusPlayer = focusOnPress(view, stage);

  // The help button, or ?, opens the keys and gestures by the button and
  // shuts them again
  setIcon(helpButton, phQuestionMark);

  const helpWired = helpToggle(
    find("gw-popover", "shortcuts"),
    helpButton,
    stage,
  );

  help = helpWired;

  // On a touch screen: one finger across the picture goes back or on 10
  // seconds, two the previous or next recording, and three up or down open
  // or close the help
  if (stage !== null) {
    onSwipe(
      stage,
      (swipe) => {
        // The help lives in the bar, which Groundwork makes inert while it's
        // hidden under its `touch` option, so nothing in the help could be
        // pressed. A key brings the bar back first
        if (
          swipe.fingers === 3 &&
          swipe.direction === "up" &&
          view?.querySelector("[data-overlay-along]")
        ) {
          stage.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Shift", bubbles: true }),
          );
        }

        if (helpWired.swipe(swipe)) return;

        const ways: Record<SwipeDirection, -1 | 0 | 1> = {
          left: 1,
          right: -1,
          up: 0,
          down: 0,
        };

        const across = ways[swipe.direction];

        if (swipe.fingers === 1 && across !== 0) seekBy(10 * across);
        else if (swipe.fingers === 2 && across !== 0) skip(across);
      },
      { ignore: swipeIgnore },
    );
  }

  showState();

  return {
    start: (today, list) => {
      lastDay = today;
      cameras = list;

      showCameras();

      if (waiting !== undefined) void follow(waiting);

      waiting = undefined;

      // Cameras that went, such as a source's once it's turned off, stop
      // playing, and the address leaves them out
      const left = ticked.filter((id) => placeOf(id) !== -1);

      if (left.length < ticked.length && day !== "") {
        const lead = left.includes(camera) ? camera : (left[0] ?? list[0]?.id);

        if (lead !== undefined) {
          ask({
            camera: lead,
            ...(left.length > 1 && { cameras: left }),
            date: day,
          });
        }
      }
    },
    open: (search) => {
      asked = search;
      showing = true;

      if (cameras.length === 0) waiting = search;
      else void follow(search);
    },
    again: () => {
      if (asked === undefined || cameras.length === 0) return;

      // As moving on does, so the day left doesn't stay on the screen
      if (asked.date === undefined && day !== lastDay) {
        player?.stop();
        hideNote();
      }

      void follow(asked);
    },
    today: (today, back = false) => {
      lastDay = today;
      showLastDay();
      moveOn(back);
    },
    pause: () => {
      showing = false;
      player?.pause();
      keepPosition(true);
    },
    focus: focusPlayer,
  };
};
