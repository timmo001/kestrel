/**
 * Several cameras' players on one clock, for the Recordings page. Each
 * ticked camera has a tile with its own video and player. At each moment,
 * the cameras that recorded then play their recording from that point, and
 * the rest show a placeholder until their next recording starts. One
 * camera's video keeps the time: the picked one when it recorded then, or
 * else the first that did. The others are put back on its time when they
 * drift. With nothing recorded on any of them, it runs on to the next
 * recording on any. Between clips, a tile holds its last frame and fades it
 * out over the next. While one camera waits for video, the others hold
 * where they are, so they play on together rather than drifting apart. One
 * camera can be shown alone, the others let go until the grid comes back.
 * Why a camera's video stopped shows over its own tile. Each tile plays
 * what the quality picked calls for with the clip it's on. It answers what
 * the page asks of one player, so the page drives one camera or several the
 * same way.
 */
import { cameraParts, type CameraId } from "@timmo001/kestrel-core";
import { cameraLabel, subRatioOf } from "./cameras.ts";
import { momentAt, nextMoment, type Track } from "./moments.ts";
import { keyEvery, speedUpFor, viewFor, type Quality } from "./quality.ts";
import {
  fullView,
  playerFor,
  sameView,
  toSeconds,
  type Clip,
  type Player,
  type View,
} from "./recording-player.ts";
import { element } from "./shared.ts";
import { applyTiling, clearTiling, roomIn, tilingFor } from "./tiling.ts";

/** A camera's tile, as the page sees it. */
export interface GroupTile {
  readonly camera: CameraId;
  readonly figure: HTMLElement;
  readonly video: HTMLVideoElement;
}

/** One camera's tile: its figure, video, held frame and player. */
interface Tile extends GroupTile {
  readonly hold: HTMLCanvasElement;
  readonly player: Player;
}

export interface GroupEvents {
  /** The time moved on. */
  readonly onTime: () => void;
  /** It played, paused or stopped, or another camera keeps the time. */
  readonly onState: () => void;
  /** A tile other than the picked camera's was clicked. */
  readonly onPick: (camera: CameraId) => void;
  /**
   * Every camera has played all it has: whether to wait for more, as
   * today's newest recording grows, rather than stop.
   */
  readonly onCaughtUp: () => boolean;
}

export interface Group extends Omit<Player, "view"> {
  /**
   * The cameras to play, in order, and the picked one, which comes first and
   * largest. Those `pending` shimmer, as their recordings are still coming.
   */
  readonly setCameras: (
    tracks: ReadonlyArray<Track>,
    picked: CameraId,
    pending?: ReadonlyArray<CameraId>,
  ) => void;
  /** Stops the `pending` ones shimmering, as no more is coming for them. */
  readonly settle: () => void;
  /** Shows the picked camera alone, or every camera again, on the same clock. */
  readonly solo: (on: boolean) => void;
  /**
   * Tiles the cameras smartly, sized to the space they have as on Live, or
   * in each count's fixed layout; and again as that space changes size.
   */
  readonly tile: (smart: boolean) => void;
  /** The video that keeps the time, for a still, a held frame and the frame step. */
  readonly video: () => HTMLVideoElement | undefined;
  /** The picked camera's video. */
  readonly lead: () => HTMLVideoElement | undefined;
  /** Each camera's tile and video, for the zoom. */
  readonly tiles: () => ReadonlyArray<GroupTile>;
  readonly paused: () => boolean;
  readonly resume: () => void;
  readonly pause: () => void;
  /**
   * Plays at `speed` times real time in the quality picked, now and for what
   * loads next.
   */
  readonly pick: (choice: {
    readonly speed: number;
    readonly quality: Quality;
  }) => void;
  /** What the picked camera plays, or else the one keeping the time. */
  readonly playing: () => View;
  /** Pauses and moves every video on by `seconds`. */
  readonly step: (seconds: number) => void;
}

/** How many cameras the layouts take at once. */
export const mostCameras = 4;

/** How long the cameras hold for one waiting for its video, in milliseconds. */
const holdLimit = 10_000;

/** Seconds of play a camera that held the others has loaded before they go on. */
const resumeAhead = 2;

const isPlaying = (video: HTMLVideoElement) =>
  !video.paused && video.readyState >= 3;

/**
 * Holds a tile's last frame over it while its video loads another clip, then
 * fades it out once the new one draws, rather than a shimmer between clips.
 */
const holdFrame = ({ video, hold }: Tile) => {
  if (video.readyState < 2 || video.videoWidth === 0) return;

  hold.width = video.videoWidth;
  hold.height = video.videoHeight;
  hold.getContext("2d")?.drawImage(video, 0, 0);
  hold.style.transform = video.style.transform;
  hold.style.objectFit = getComputedStyle(video).objectFit;
  hold.toggleAttribute("data-shown", true);

  const release = () => hold.removeAttribute("data-shown");
  const timer = setTimeout(release, 4000);

  video.addEventListener(
    "loadeddata",
    () =>
      video.requestVideoFrameCallback(() => {
        clearTimeout(timer);
        release();
      }),
    { once: true },
  );
};

const releaseFrame = ({ hold }: Tile) => hold.removeAttribute("data-shown");

/** Plays several cameras' recordings in `grid`, as one. */
export const playerGroup = (grid: HTMLElement, events: GroupEvents): Group => {
  const tiles = new Map<CameraId, Tile>();
  let tracks: ReadonlyArray<Track> = [];
  let picked: CameraId = "";
  /** The tile whose video keeps the time. */
  let driver: Tile | undefined;
  /** Whether it should be playing, rather than paused or stopped. */
  let playing = false;
  /** Whether it's played all there is so far and waits for more, still playing. */
  let following = false;
  /** How many times real time it plays at, and the quality picked. */
  let speed = 1;
  let quality: Quality = "automatic";
  /** The videos' own rate: the speed, less the server's part of it. */
  let playbackRate = 1;
  /** What each tile's clip plays as. */
  const views = new Map<Tile, View>();
  /** Whether the picked camera shows alone. */
  let alone = false;
  /** Whether the tiles are sized to the space, rather than in fixed layouts. */
  let smart = true;

  /** The cameras showing: every one, or the picked one alone. */
  const shownTracks = () =>
    alone ? tracks.filter((track) => track.camera === picked) : tracks;

  /** The recorder second the clock is at, from the video keeping the time. */
  const now = () => {
    const clip = driver?.player.clip();
    const offset = driver?.player.offset();

    return clip === undefined || offset === undefined
      ? undefined
      : toSeconds(clip.begin) + offset;
  };

  /**
   * Where the clock is to go on from: the end of the clip keeping the time
   * once it's played out, as its last frame can stop short of it, or else
   * the time it's at.
   */
  const clockAt = () => {
    const clip = driver?.player.clip();

    return clip !== undefined && driver?.video.ended === true
      ? toSeconds(clip.end)
      : now();
  };

  /**
   * How far a follower may drift before it's put back: half a second, or a
   * quarter of a second's play at speed, as each seek can cost a reload
   */
  const tolerance = () => Math.max(0.5, speed * 0.25);

  /** Seconds of the clip a follower has to play to catch up with the clock; 0 when it's level or ahead. */
  const behindBy = (tile: Tile) => {
    const at = now();
    const clip = tile.player.clip();
    const offset = tile.player.offset();

    return tile === driver ||
      at === undefined ||
      clip === undefined ||
      offset === undefined
      ? 0
      : Math.max(0, at - toSeconds(clip.begin) - offset);
  };

  /**
   * Whether a follower is behind the clock where it has nothing loaded yet,
   * but near enough to catch up. It's waited for, rather than put on the
   * clock's time with a seek: that loads again from there, and at speed a
   * camera that loads slowly fell further behind with each one. One with
   * the whole clip loaded has nothing more coming to wait for.
   */
  const isLagging = (tile: Tile) => {
    const gap = behindBy(tile);
    const offset = tile.player.offset() ?? 0;

    return (
      gap > tolerance() &&
      tile.player.ahead() !== Infinity &&
      gap < Math.max(10, speed * 4) &&
      !tile.player.loaded(offset + gap)
    );
  };

  /** The tiles holding the others now. */
  const holding = new Set<Tile>();

  /**
   * The tiles that ran out of video partway through the clip they're on.
   * Every clip takes a moment to start, which says nothing of how fast the
   * camera's video comes; running out partway through does.
   */
  const running = new Set<Tile>();

  /**
   * Whether a tile should be showing video but hasn't enough to play yet:
   * with none at the playhead, or behind the clock and catching up. One that
   * ran out partway through its clip goes on holding the others until it
   * has a couple of seconds' play loaded, so they don't stop and start with
   * each frame that comes; a clip just starting plays from its first. A
   * tile with a problem waits for nothing.
   */
  const isWaiting = (tile: Tile) =>
    tile.player.clip() !== undefined &&
    tile.figure.dataset.empty === undefined &&
    !tile.figure.hasAttribute("data-problem") &&
    !tile.video.ended &&
    (tile.video.readyState < 3 ||
      (holding.has(tile) &&
        running.has(tile) &&
        tile.player.ahead() < resumeAhead) ||
      isLagging(tile));

  /** When each tile waiting for video started to. */
  const waitingSince = new Map<Tile, number>();

  /** Whether a tile waiting holds the others: only for so long, so one whose video never comes doesn't stop them all. */
  const isStalled = (tile: Tile) => {
    if (!isWaiting(tile)) {
      waitingSince.delete(tile);
      holding.delete(tile);
      tile.figure.removeAttribute("data-holding");

      return false;
    }

    const since = waitingSince.get(tile) ?? Date.now();

    waitingSince.set(tile, since);

    const stalled = Date.now() - since < holdLimit;

    if (stalled) holding.add(tile);
    else holding.delete(tile);

    tile.figure.toggleAttribute("data-holding", stalled);

    return stalled;
  };

  const held = () => [...tiles.values()].filter(isStalled).length > 0;

  /**
   * Holds the tiles with video where they are while another waits for its
   * own, then plays them on together. The one waited for waits too, so it
   * loads ahead rather than playing each frame as it comes and running out
   * again; only one behind the clock plays on meanwhile, to catch up.
   */
  const holdBack = () => {
    if (!playing) return;

    const hold = held();

    for (const tile of tiles.values()) {
      if (
        tile.player.clip() === undefined ||
        tile.figure.dataset.empty !== undefined ||
        tile.video.ended
      ) {
        continue;
      }

      if (isStalled(tile)) {
        const lagging = isLagging(tile);

        if (tile.video.paused && lagging) {
          void tile.video.play().catch(() => undefined);
        } else if (!tile.video.paused && !lagging) {
          tile.video.pause();
        }

        continue;
      }

      if (hold && !tile.video.paused) tile.video.pause();
      else if (!hold && tile.video.paused) {
        void tile.video.play().catch(() => undefined);
      }
    }
  };

  /**
   * The tiles playing key frames only, as they couldn't load the whole
   * stream as fast as it plays. A camera with a large picture, such as a
   * 2560×1920 doorbell, comes from the server at only about six times real
   * time, so at speed it held the others back most of the time; its key
   * frames are a small part of that. Any other speed starts them all on the
   * whole stream again.
   */
  const lean = new Set<Tile>();

  /** When each tile held the others lately, at the moments it's looked at. */
  const heldAt = new Map<Tile, Array<number>>();

  /**
   * The view a tile plays: what its clip calls for, or its key frames only.
   * Those are one per second of recording, or fewer past 16 times, as about
   * 16 a second is as many as show.
   */
  const viewOf = (tile: Tile): View => {
    const view = views.get(tile) ?? fullView;

    return lean.has(tile) && view.every === undefined
      ? { ...view, every: keyEvery(speed) }
      : view;
  };

  /**
   * Whether a tile's clip plays from its source, as Kestrel's own footage of
   * the time plays in its place where the day has any, and whether that
   * source can send the sub stream.
   */
  const sourceOf = (tile: Tile, clip: Clip) => {
    const then =
      tracks
        .find((track) => track.camera === tile.camera)
        ?.recordings.filter(
          (recording) =>
            recording.begin < clip.end && recording.end > clip.begin,
        ) ?? [];

    const remote =
      then.length > 0 && then.every((recording) => recording.remote === true);

    return {
      recorder: cameraParts(tile.camera).source,
      remote,
      sub: remote && then.some((recording) => recording.sub === true),
    };
  };

  /**
   * Works out what each shown tile's clip plays as, as a recorder's full
   * stream is shared between those playing from it. Returns the tiles whose
   * view changed.
   */
  const choose = (playing: ReadonlyArray<readonly [Tile, Clip]>) => {
    const sources = playing.map(
      ([tile, clip]) => [tile, sourceOf(tile, clip)] as const,
    );

    const changed = new Set<Tile>();

    for (const [tile, source] of sources) {
      const next = viewFor(quality, speed, {
        ...source,
        sharing: sources.filter(
          ([, other]) => other.remote && other.recorder === source.recorder,
        ).length,
      });

      if (sameView(next, views.get(tile) ?? fullView)) continue;

      views.set(tile, next);
      lean.delete(tile);
      tile.figure.removeAttribute("data-lean");
      changed.add(tile);
    }

    return changed;
  };

  /** Starts every camera on the whole stream again, as they next load. */
  const resetLean = () => {
    for (const tile of lean) tile.figure.removeAttribute("data-lean");

    lean.clear();
    heldAt.clear();
  };

  /** How often holds are looked at, in milliseconds. */
  const lookEvery = 250;

  /**
   * A tile that's held the others for a quarter of the last 12 seconds, at
   * four times or faster, goes to key frames only. Only while another has
   * video to play: when they all load at once, as after a change of speed,
   * none is slower than the rest yet.
   */
  const watchLean = () => {
    if (!playing || speed < 4) return;

    const others = [...tiles.values()].some(
      (tile) =>
        tile.player.clip() !== undefined &&
        tile.figure.dataset.empty === undefined &&
        !holding.has(tile),
    );

    if (!others) return;

    const since = Date.now() - 12_000;

    for (const tile of holding) {
      // Key frames make no clip start sooner
      if (!running.has(tile)) continue;

      const times = [...(heldAt.get(tile) ?? []), Date.now()].filter(
        (time) => time > since,
      );

      heldAt.set(tile, times);

      if (lean.has(tile) || times.length * lookEvery < 3000) continue;

      lean.add(tile);
      tile.figure.toggleAttribute("data-lean", true);
      heldAt.delete(tile);
      waitingSince.delete(tile);
      holding.delete(tile);
      tile.player.view(viewOf(tile));
      // What it plays, as the page names it, has changed
      events.onState();
    }
  };

  // Video loading and catching up shows in no event of its own while the
  // others are held, so it's looked at often while playing
  setInterval(() => {
    watchLean();
    holdBack();
  }, lookEvery);

  /** Puts every tile on the clock at `at`, in recorder seconds; returns the loads it started. */
  const align = (at: number, exact: boolean): Array<Promise<void>> => {
    const moment = momentAt(shownTracks(), picked, at);

    if (moment.driver === undefined) {
      const next = nextMoment(shownTracks(), at);

      // Nothing on any camera until the end of the day: stop there, or wait
      // there for more, still playing, as the cameras record on today
      if (next === undefined) {
        following = playing && events.onCaughtUp();

        if (!following) {
          playing = false;

          for (const tile of tiles.values()) tile.video.pause();
        }

        events.onState();

        return [];
      }

      return align(next, true);
    }

    following = false;

    const keeper = tiles.get(moment.driver);
    const changed = keeper !== driver;
    const started: Array<Promise<void>> = [];

    driver = keeper;

    const turned = choose(
      moment.shown.flatMap(({ camera, recording }) => {
        const tile = tiles.get(camera);

        return tile === undefined || recording === undefined
          ? []
          : [[tile, recording] as const];
      }),
    );

    for (const { camera, recording } of moment.shown) {
      const tile = tiles.get(camera);

      if (tile === undefined) continue;

      tile.figure.toggleAttribute(
        "data-repaired",
        recording?.repaired === "mixed pictures",
      );

      if (recording === undefined) {
        if (tile.player.clip() !== undefined) tile.player.stop();

        releaseFrame(tile);
        tile.figure.dataset.empty = "";
        continue;
      }

      delete tile.figure.dataset.empty;

      const into = at - toSeconds(recording.begin);
      const current = tile.player.clip();

      // The same recording, grown since it loaded, as today's newest does,
      // loads again from where it got to once the playhead reaches its old end
      const grown =
        current?.begin === recording.begin &&
        current.end < recording.end &&
        at >= toSeconds(current.end);

      if (current?.begin !== recording.begin || grown || turned.has(tile)) {
        holdFrame(tile);
        // Stopped first, so the clip it was on isn't loaded in the new view
        tile.player.stop();
        tile.player.view(viewOf(tile));
        started.push(tile.player.play(recording, into, playing));
        continue;
      }

      // A tile still loading would only start loading again, and one behind
      // and catching up is waited for
      const drift = Math.abs((tile.player.offset() ?? into) - into);

      if (
        exact ||
        (isPlaying(tile.video) && drift > tolerance() && !isStalled(tile))
      ) {
        tile.player.seek(into);
      }

      // A tile held for another loading plays on once that one can too. One
      // at the end of its clip stays there: playing it would start it again
      if (playing && tile.video.paused && !tile.video.ended && !held()) {
        void tile.video.play().catch(() => undefined);
      } else if (!playing && !tile.video.paused) {
        tile.video.pause();
      }
    }

    if (changed || turned.size > 0) events.onState();

    return started;
  };

  const makeTile = (camera: CameraId): Tile => {
    const figure = element("figure");
    const video = element("video");
    const hold = element("canvas");
    const label = cameraLabel(camera);

    figure.className = "player-tile";
    figure.dataset.camera = camera;
    // Where the clip first played from, to tell running out partway through
    // it from a slow start
    let playedFrom: number | undefined;

    video.addEventListener("loadstart", () => {
      running.delete(tile);
      playedFrom = undefined;
    });

    video.addEventListener("playing", () => {
      playedFrom ??= video.currentTime;
    });

    // After a second or so of play, whatever the speed
    video.addEventListener("waiting", () => {
      if (
        playedFrom !== undefined &&
        video.currentTime - playedFrom > Math.max(1, video.playbackRate)
      ) {
        running.add(tile);
      }
    });

    // A shimmer from when the tile's given a clip until its first frame, so
    // the picture fades in rather than popping in. The last clip can empty
    // out after that, which leaves the next one's shimmer be
    video.addEventListener("loadeddata", () => {
      delete figure.dataset.loading;
    });

    video.addEventListener("emptied", () => {
      if (player.clip() === undefined) delete figure.dataset.loading;
    });

    video.className = "player-video";
    video.muted = true;
    video.playsInline = true;
    video.defaultPlaybackRate = playbackRate;
    video.playbackRate = playbackRate;
    hold.className = "player-hold";
    hold.ariaHidden = "true";
    // Why video stopped coming, over the tile's picture, until it loads a
    // clip again or the server answers with video
    const problem = element("div");

    problem.className = "player-tile-problem";
    problem.role = "status";

    const showProblem = (message: string | undefined) => {
      problem.textContent =
        message === undefined ? "" : `Video stopped: ${message}`;
      figure.toggleAttribute("data-problem", message !== undefined);
      // One that's stopped holds the others back no longer
      holdBack();
    };

    for (const type of ["loadstart", "emptied"]) {
      video.addEventListener(type, () => showProblem(undefined));
    }

    // What the server put right in the recording playing, so a fault of the
    // camera's own doesn't look like Kestrel's
    const note = element("div");

    // Short enough for two lines on a phone's tile, as the clamp hides the rest
    const noteText =
      "the camera mixed in a second picture; Kestrel left it out.";

    note.className = "player-tile-note";
    note.role = "note";
    note.title = `Repaired: ${noteText}`;
    note.append(element("strong", "Repaired:"), ` ${noteText}`);

    // Each camera prints its own channel on the picture; an empty tile says
    // which it is
    figure.append(
      video,
      hold,
      element("p", `${label}: nothing recorded`),
      note,
      problem,
    );

    const player = playerFor(video, {
      onStart: () => {
        figure.dataset.loading = "";
      },
      onProblem: showProblem,
      onLoad: () => showProblem(undefined),
      // The clock runs on from the end of the recording keeping it; a
      // follower's end only shows its placeholder
      onEnded: (ended) => {
        const at =
          tile === driver
            ? toSeconds(ended.end)
            : (now() ?? toSeconds(ended.end));

        void Promise.all(align(at, tile === driver));
      },
    });

    const tile = { camera, figure, video, hold, player };

    video.addEventListener("timeupdate", () => {
      if (tile !== driver) return;

      const at = now();

      if (at !== undefined) void Promise.all(align(at, false));

      events.onTime();
    });

    for (const type of ["play", "pause", "emptied"]) {
      video.addEventListener(type, () => {
        if (tile === driver) events.onState();
      });
    }

    // The sub stream from a recorder squeezes the picture into another
    // shape, which is drawn stretched back out; anything else, such as a
    // copy that's the main stream whatever's asked for, at its own shape
    for (const type of ["loadedmetadata", "resize"]) {
      video.addEventListener(type, () => {
        const ratio = subRatioOf(camera);
        const own = video.videoWidth / (video.videoHeight || 1);

        figure.toggleAttribute(
          "data-squeezed",
          viewOf(tile).stream === "sub" &&
            ratio !== null &&
            video.videoWidth > 0 &&
            Math.abs(own - ratio) > 0.05,
        );
      });
    }

    // Each change in whether it has video to play holds the others, or lets
    // them go
    for (const type of [
      "waiting",
      "canplay",
      "playing",
      "seeked",
      "emptied",
      "ended",
    ]) {
      video.addEventListener(type, holdBack);
    }

    figure.addEventListener("click", () => {
      if (camera !== picked) events.onPick(camera);
    });

    return tile;
  };

  const stop = () => {
    for (const tile of tiles.values()) {
      tile.player.stop();
      releaseFrame(tile);
      delete tile.figure.dataset.empty;
      tile.figure.removeAttribute("data-repaired");
    }

    driver = undefined;
    playing = false;
    following = false;
    events.onState();
  };

  /**
   * Lays the grid out for the cameras showing. While the picked one shows
   * alone, the others let go of their video, so it has the recorder's
   * bandwidth to itself.
   */
  const arrange = () => {
    const count = alone ? 1 : Math.max(tiles.size, 1);
    const area = grid.parentElement;

    // Hidden, the space measures nothing, so the last tiling stays until it
    // shows again
    const tiled =
      smart && count > 1 && area !== null
        ? tilingFor(count, ...roomIn(area))
        : undefined;

    grid.toggleAttribute("data-alone", alone);

    if (smart && count > 1) {
      grid.dataset.layout = "smart";

      if (tiled !== undefined) applyTiling(grid, tiled);
    } else {
      grid.dataset.layout = String(count);
      clearTiling(grid);
    }

    for (const tile of tiles.values()) {
      tile.figure.toggleAttribute("data-picked", tile.camera === picked);

      if (!alone || tile.camera === picked) continue;

      if (tile.player.clip() !== undefined) tile.player.stop();

      releaseFrame(tile);

      if (tile === driver) driver = undefined;
    }
  };

  return {
    setCameras: (next, pickedCamera, pending = []) => {
      const at = clockAt();
      const wanted = new Set(next.map((track) => track.camera));

      const sameSet =
        wanted.size === tiles.size &&
        [...tiles.keys()].every((camera) => wanted.has(camera));

      for (const [camera, tile] of tiles) {
        if (!wanted.has(camera)) {
          tile.player.stop();
          tile.figure.remove();
          tiles.delete(camera);
          views.delete(tile);

          if (tile === driver) driver = undefined;
        }
      }

      tracks = next;
      picked = pickedCamera;

      // The picked camera first, so it's the large one in three. Only as
      // the cameras change: picking another leaves them where they are, so
      // a tile doesn't move from under the pointer, as for a double click
      if (!sameSet) {
        const order = [
          ...next.filter((track) => track.camera === picked),
          ...next.filter((track) => track.camera !== picked),
        ];

        for (const track of order) {
          if (!tiles.has(track.camera)) {
            tiles.set(track.camera, makeTile(track.camera));
          }
        }

        grid.replaceChildren(
          ...order.flatMap((track) => tiles.get(track.camera)?.figure ?? []),
        );
      }

      for (const tile of tiles.values()) {
        tile.figure.toggleAttribute(
          "data-pending",
          pending.includes(tile.camera),
        );
      }

      arrange();

      // Cameras joining part way through come in at the clock's time
      if (at !== undefined) void Promise.all(align(at, false));
    },
    settle: () => {
      for (const tile of tiles.values()) delete tile.figure.dataset.pending;
    },
    solo: (on) => {
      if (on === alone) return;

      const at = now();

      alone = on;
      arrange();

      // Back to the grid, the others load again at the clock's time
      if (at !== undefined) void Promise.all(align(at, false));

      events.onState();
    },
    tile: (next) => {
      smart = next;
      arrange();
    },
    play: async (clip: Clip, from = 0, autoplay = true) => {
      playing = autoplay;

      const at = toSeconds(clip.begin) + from;

      if (momentAt(shownTracks(), picked, at).driver !== undefined) {
        await Promise.all(align(at, true));

        return;
      }

      // A stretch none of the lists has, such as a kept position from
      // before they loaded: its own camera plays it alone
      const tile = tiles.get(clip.camera) ?? tiles.values().next().value;

      if (tile === undefined) return;

      driver = tile;
      holdFrame(tile);
      choose([[tile, clip]]);
      tile.player.stop();
      tile.player.view(viewOf(tile));
      await tile.player.play(clip, from, autoplay);
    },
    stop,
    seek: (to) => {
      const clip = driver?.player.clip();

      if (clip !== undefined)
        void Promise.all(align(toSeconds(clip.begin) + to, true));
    },
    pick: (choice) => {
      const before = new Map(
        [...tiles.values()].map((tile) => [tile, viewOf(tile)]),
      );

      // Another speed or quality tries every camera on the whole stream again
      if (choice.speed !== speed || choice.quality !== quality) resetLean();

      speed = choice.speed;
      quality = choice.quality;
      playbackRate = speed / speedUpFor(speed);

      for (const tile of tiles.values()) {
        tile.video.defaultPlaybackRate = playbackRate;
        tile.video.playbackRate = playbackRate;
      }

      choose(
        shownTracks().flatMap((track) => {
          const tile = tiles.get(track.camera);
          const clip = tile?.player.clip();

          return tile === undefined || clip === undefined
            ? []
            : [[tile, clip] as const];
        }),
      );

      // Another view loads the clip again from where it was
      for (const [tile, view] of before) {
        if (tile.player.clip() === undefined) continue;

        if (!sameView(view, viewOf(tile))) holdFrame(tile);

        tile.player.view(viewOf(tile));
      }
    },
    playing: () => {
      const lead = tiles.get(picked);
      const tile = lead?.player.clip() === undefined ? driver : lead;

      return tile === undefined ? fullView : viewOf(tile);
    },
    clip: () => driver?.player.clip(),
    offset: () => driver?.player.offset(),
    time: () => driver?.player.time(),
    loaded: (to) => driver?.player.loaded(to) ?? false,
    ahead: () => driver?.player.ahead() ?? 0,
    video: () => driver?.video,
    lead: () => tiles.get(picked)?.video,
    tiles: () => [...tiles.values()],
    // Held for another camera's video, or waiting for more to be recorded,
    // it's still playing
    paused: () =>
      driver === undefined ||
      !playing ||
      (driver.video.paused && !held() && !following),
    resume: () => {
      playing = true;

      const at = clockAt();

      if (at !== undefined) void Promise.all(align(at, false));

      if (driver !== undefined && driver.video.paused && !held()) {
        void driver.video.play().catch(() => undefined);
      }

      holdBack();
      // Held for another camera, no video starts, so nothing else says so
      events.onState();
    },
    pause: () => {
      playing = false;

      for (const tile of tiles.values()) tile.video.pause();

      // Held, the videos were paused already, so none says it's paused
      events.onState();
    },
    step: (seconds) => {
      playing = false;

      for (const tile of tiles.values()) {
        tile.video.pause();

        if (tile.player.clip() !== undefined) tile.video.currentTime += seconds;
      }
    },
  };
};
