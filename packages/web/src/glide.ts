/**
 * Move mode's change on the Live page: the live cameras glide to their new
 * places and sizes as the camera panel slides in or out. Never a View
 * Transition: Android draws the videos black for a frame or two as they take
 * over from their snapshots at its end.
 */
import { fadeIn, motionDuration, reducedMotion } from "@timmo001/groundwork-ui";
import { element } from "./shared.ts";

/** What glides: the Live page's stage and the cameras' grid in it. */
export interface GlideOptions {
  readonly stage: HTMLElement | null;
  readonly grid: HTMLElement | null;
}

/** Move mode's change, animated. */
export interface Glide {
  /**
   * Runs a change that brings the panel in or takes it out, moving everything
   * from where it is now, part way through the last change or not.
   */
  readonly run: (change: () => void) => void;
  /** Puts everything in its place at once. */
  readonly settle: () => void;
}

/** Wires the glide for the Live page. */
export const moveGlide = ({ stage, grid }: GlideOptions): Glide => {
  let running: ReadonlyArray<Animation> = [];

  /** Holds the panel while it slides away, out of the page's layout. */
  const leaving = element("div");

  leaving.className = "live-steer-leaving";
  leaving.inert = true;

  const settle = () => {
    for (const animation of running) animation.cancel();

    running = [];
    leaving.replaceChildren();
    leaving.remove();
  };

  // What it glides to moves as the window turns or changes size
  window.addEventListener("resize", settle);

  const run = (change: () => void) => {
    if (stage === null || grid === null || document.hidden) {
      settle();
      change();

      return;
    }

    const panelIn = (parent: HTMLElement) => {
      const found = parent.querySelector(":scope > .live-steer-dock");

      return found instanceof HTMLElement ? found : null;
    };

    const tiles = () => [...grid.querySelectorAll("figure")];

    // By the camera, as going to one alone and back builds the tiles again
    const before = new Map(
      tiles().map((tile) => [
        tile.style.viewTransitionName,
        tile.getBoundingClientRect(),
      ]),
    );

    const style = getComputedStyle(stage);

    // The edge the panel sits on, as its styles place it
    const away = !matchMedia("(orientation: landscape)").matches
      ? "0 100%"
      : style.direction === "rtl"
        ? "-100% 0"
        : "100% 0";

    const panel = panelIn(stage);
    const moving = panel ?? panelIn(leaving);
    const from = moving === null ? away : getComputedStyle(moving).translate;

    settle();

    const place = panel?.getBoundingClientRect();

    change();

    const arrived = panelIn(stage);

    if (reducedMotion()) {
      if (arrived !== null && panel === null) {
        running = [
          arrived.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: motionDuration(stage, "--gw-motion-fade", 150),
          }),
        ];
      }

      return;
    }

    const slow = motionDuration(stage, "--gw-motion-slow", 350);

    const easing = (name: string, fallback: string) =>
      style.getPropertyValue(name).trim() || fallback;

    const started = tiles().map((tile) => {
      const was = before.get(tile.style.viewTransitionName);
      const now = tile.getBoundingClientRect();

      if (was === undefined || was.width === 0 || now.width === 0) {
        return fadeIn(tile);
      }

      return tile.animate(
        [
          {
            transformOrigin: "0 0",
            transform: `translate(${was.left - now.left}px, ${was.top - now.top}px) scale(${was.width / now.width}, ${was.height / now.height})`,
          },
          { transformOrigin: "0 0", transform: "none" },
        ],
        { duration: slow, easing: easing("--gw-motion-easing", "ease") },
      );
    });

    if (arrived !== null && panel === null) {
      started.push(
        arrived.animate([{ translate: from }, { translate: "0 0" }], {
          duration: slow,
          easing: easing("--gw-motion-easing-enter", "ease-out"),
        }),
      );
    } else if (arrived === null && panel !== null && place !== undefined) {
      // The change took it out of the page: it slides away over where it was,
      // under the cameras
      for (const side of ["left", "top", "width", "height"] as const) {
        leaving.style[side] = `${place[side]}px`;
      }

      leaving.append(panel);
      stage.prepend(leaving);

      // Its arrival backwards, so it starts fast, ahead of the cameras
      const exit = panel.animate([{ translate: away }, { translate: from }], {
        direction: "reverse",
        duration: motionDuration(stage, "--gw-motion-normal", 250),
        easing: easing("--gw-motion-easing-exit", "ease-in"),
        fill: "forwards",
      });

      exit.addEventListener("finish", () => {
        leaving.replaceChildren();
        leaving.remove();
        exit.cancel();
      });

      started.push(exit);
    }

    running = started;
  };

  return { run, settle };
};
