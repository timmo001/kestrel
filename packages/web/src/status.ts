/**
 * The label on a camera's picture on Live that says what it's busy with, such
 * as how far along a print is and how long is left. It keeps up by asking
 * every couple of seconds, which the server answers from what the camera last
 * said, and shows nothing for a camera that's idle or can't be reached.
 */
import {
  cameraParts,
  type CameraId,
  type CameraStatus,
} from "@timmo001/kestrel-core";
import { Effect } from "effect";
import { HttpClientError } from "effect/http";
import { call } from "./api.ts";
import type { Box } from "./caption.ts";
import { cameraLabel } from "./cameras.ts";
import { element } from "./shared.ts";
import { statusWords } from "./status-words.ts";

/** How often a camera is asked, in milliseconds, and one that couldn't say. */
const askEvery = 2000;
const askAgainEvery = 10_000;

/** How long an answer has before it's given up on. */
const answerWait = "10 seconds";

/** What's known of a camera, and when to ask it next. */
interface Asked {
  status: CameraStatus | undefined;
  asking: boolean;
  /** When it's worth asking again, by `performance.now()`. */
  next: number;
}

export interface StatusOptions {
  /** The cameras on the page that say what they're busy with. */
  readonly cameras: () => ReadonlyArray<CameraId>;
  /** Whether the page shows, so it's worth keeping up. */
  readonly watching: () => boolean;
  /** Runs when what a camera says may have changed. */
  readonly onChange: (camera: CameraId) => void;
}

export interface CameraStatuses {
  /** Asks the cameras on the page now that aren't being asked and are due. */
  readonly ask: () => void;
  /** Paints a camera's label with what it last said. */
  readonly paint: (label: HTMLElement, camera: CameraId) => void;
  /** Forgets them all, so coming back shows nothing old. */
  readonly leave: () => void;
}

/** A label for a camera's status, empty until it's painted. Presses go through it to the picture. */
export const statusLabel = () => {
  const label = element("div");

  label.className = "live-status";
  label.hidden = true;
  // One thing with a name, read when it's reached and never announced
  label.setAttribute("role", "img");

  return label;
};

const words = (name: string, text: string) => {
  const part = element("span", text);

  part.className = `live-status-${name}`;

  return part;
};

/**
 * Keeps a label in the corner of its picture, given where that shows in its
 * tile, as the tile can be taller or wider than the picture.
 */
export const placeStatus = (
  label: HTMLElement,
  picture: Box | undefined,
  tile: Element,
) => {
  const area = tile.getBoundingClientRect();

  label.style.setProperty(
    "--picture-start",
    `${picture === undefined ? 0 : picture.left - area.left}px`,
  );

  label.style.setProperty(
    "--picture-end",
    `${picture === undefined ? 0 : area.bottom - picture.bottom}px`,
  );
};

/** Follows what the cameras on Live are busy with. */
export const cameraStatuses = (options: StatusOptions): CameraStatuses => {
  const known = new Map<CameraId, Asked>();

  /** Asks one camera, and shows nothing for it when it can't say. */
  const askOne = async (camera: CameraId, asked: Asked) => {
    asked.asking = true;

    const { status, wait } = await call((api) =>
      api.cameras.status({ params: cameraParts(camera) }).pipe(
        Effect.timeout(answerWait),
        Effect.match({
          onSuccess: (said) => ({ status: said, wait: askEvery }),
          onFailure: (error) => ({
            status: undefined,
            // A device that may only see pictures is refused every time
            wait:
              HttpClientError.isHttpClientError(error) &&
              error.response?.status === 403
                ? Number.POSITIVE_INFINITY
                : askAgainEvery,
          }),
        }),
      ),
    );

    asked.asking = false;
    asked.status = status;
    asked.next = performance.now() + wait;

    // Not one forgotten since
    if (known.get(camera) === asked) options.onChange(camera);
  };

  const ask = () => {
    if (!options.watching() || document.hidden) return;

    const now = performance.now();

    for (const camera of options.cameras()) {
      const asked = known.get(camera) ?? {
        status: undefined,
        asking: false,
        next: now,
      };

      known.set(camera, asked);

      if (!asked.asking && now >= asked.next) void askOne(camera, asked);
    }
  };

  setInterval(ask, askEvery / 4);
  document.addEventListener("visibilitychange", ask);

  return {
    ask,
    paint: (label, camera) => {
      const status = known.get(camera)?.status;
      const said = status === undefined ? undefined : statusWords(status);

      label.hidden = said === undefined;

      if (said === undefined) {
        label.replaceChildren();
        label.removeAttribute("aria-label");

        return;
      }

      const name = `${cameraLabel(camera)}: ${said.spoken}`;

      // Left alone while it says the same, so nothing's drawn again
      if (label.getAttribute("aria-label") === name) return;

      label.setAttribute("aria-label", name);
      label.dataset["activity"] = said.activity;

      const line = element("span");

      line.className = "live-status-line";
      line.append(words("full", said.full), words("short", said.short));

      if (said.more !== "") line.append(words("more", said.more));

      label.replaceChildren(line);

      if (said.percent !== null) {
        const bar = element("span");

        bar.className = "live-status-bar";
        bar.style.setProperty("--progress", `${said.percent}%`);
        label.append(bar);
      }
    },
    leave: () => known.clear(),
  };
};
