/**
 * A camera's light on the Live page, such as the one in a printer: a button
 * that's lit while the light is on. A press shows as pending until the camera
 * reports it, and says so where it fails. It keeps up with a light changed
 * elsewhere, such as at the camera itself, by asking every few seconds, which
 * the server answers from what the camera last said.
 */
import {
  cameraParts,
  SourceUnavailable,
  type CameraId,
  type LightState,
} from "@timmo001/kestrel-core";
import { Effect } from "effect";
import { call } from "./api.ts";
import { cameraLabel } from "./cameras.ts";
import { phLightbulb, phLightbulbFilament } from "./icons.ts";
import { controlIcon, element, followFullscreen } from "./shared.ts";

/** How often the button asks whether the light is still as it shows. */
const askEvery = 2000;

/** What's known of a light: nothing yet, whether it's on, or why it can't be told. */
type Known =
  | { readonly kind: "asking" }
  | { readonly kind: "light"; readonly on: boolean }
  | { readonly kind: "unavailable"; readonly reason: string };

/** The camera the button is for. */
interface Shown {
  readonly id: CameraId;
  known: Known;
  /** What a press asked for that the camera hasn't reported yet. */
  wanted: boolean | undefined;
  /** How many times it's been asked or told something. */
  asks: number;
  /** The newest of those whose answer counts; older answers are late. */
  taken: number;
}

export interface LightOptions {
  readonly button: HTMLElementTagNameMap["gw-button"] | null;
  /** Every camera on the page with a light. The button hides without one. */
  readonly cameras: () => ReadonlyArray<CameraId>;
  /** The picked camera, which it works where several have a light. */
  readonly picked: () => CameraId | undefined;
  /** Whether the page shows, so it's worth keeping up. */
  readonly watching: () => boolean;
}

export interface LightButton {
  /** Follows the cameras and the picked one. */
  readonly show: () => void;
  /** Forgets the light, so coming back asks afresh. */
  readonly leave: () => void;
}

/** What an answer says of a light, or in words why there's none. */
const learnt = <E extends Error>(answer: Effect.Effect<LightState, E>) =>
  answer.pipe(
    Effect.match({
      onSuccess: ({ on }): Known => ({ kind: "light", on }),
      onFailure: (error): Known => ({
        kind: "unavailable",
        reason:
          error instanceof SourceUnavailable
            ? error.message
            : "Couldn't reach the server",
      }),
    }),
  );

/**
 * Wires the light to its button on the Live page. With one light on the page
 * the button is always for that one, whichever camera is picked; with
 * several, it's for the picked camera's.
 */
export const lightButton = (options: LightOptions): LightButton => {
  const { button } = options;
  const toaster = element("gw-toaster");
  let current: Shown | undefined;

  toaster.className = "live-toaster";
  followFullscreen(toaster);
  button?.toggleAttribute("toggle", true);

  /** Says what went wrong clear of the controls, as the light's camera may not show. */
  const tell = (reason: string) =>
    toaster.show(reason, { tone: "danger", key: "light" });

  const paint = () => {
    if (button === null) return;

    const known = current?.known;
    const lit = known?.kind === "light" && known.on;

    const name =
      current === undefined ? "Light" : `${cameraLabel(current.id)} light`;

    controlIcon(button, lit ? phLightbulbFilament : phLightbulb, {
      label: known?.kind === "unavailable" ? `${name}: ${known.reason}` : name,
    });

    if (lit) {
      button.appearance = "accent";
      button.variant = "brand";
    }

    button.hidden = options.cameras().length === 0;
    button.disabled = known === undefined || known.kind === "asking";
    button.pressed = lit;
    button.pending = current?.wanted !== undefined;

    // Still pressed to ask again and say why
    if (known?.kind === "unavailable") {
      button.setAttribute("aria-disabled", "true");
    } else {
      button.removeAttribute("aria-disabled");
    }
  };

  /** Asks whether the light is on, unless a press is waiting for its own answer. */
  const ask = async (camera: Shown) => {
    if (camera.wanted !== undefined) return;

    const asked = ++camera.asks;

    const known = await call((api) =>
      learnt(api.cameras.light({ params: cameraParts(camera.id) })),
    );

    if (asked < camera.taken) return;

    camera.taken = asked;
    camera.known = known;
    paint();
  };

  const press = async () => {
    const camera = current;

    if (camera === undefined || camera.known.kind === "asking") return;

    if (camera.known.kind === "unavailable") {
      await ask(camera);

      if (camera.known.kind === "unavailable") tell(camera.known.reason);

      return;
    }

    // Another press before the camera reports the last turns it back
    const on = !(camera.wanted ?? camera.known.on);
    const asked = ++camera.asks;

    camera.taken = asked;
    camera.wanted = on;
    paint();

    const known = await call((api) =>
      learnt(
        api.cameras.setLight({
          params: cameraParts(camera.id),
          payload: { on },
        }),
      ),
    );

    // A newer press answers for this one
    if (camera.asks !== asked) return;

    camera.wanted = undefined;

    if (known.kind === "light") camera.known = known;

    paint();

    if (known.kind === "unavailable") {
      tell(known.reason);
      void ask(camera);
    }
  };

  button?.addEventListener("click", () => void press());

  setInterval(() => {
    if (current !== undefined && options.watching() && !document.hidden) {
      void ask(current);
    }
  }, askEvery);

  return {
    show: () => {
      const cameras = options.cameras();
      const picked = options.picked();

      const id =
        cameras.length === 1
          ? cameras[0]
          : cameras.find((camera) => camera === picked);

      if (id !== current?.id) {
        current =
          id === undefined
            ? undefined
            : {
                id,
                known: { kind: "asking" },
                wanted: undefined,
                asks: 0,
                taken: 0,
              };

        if (current !== undefined) void ask(current);
      }

      paint();
    },
    leave: () => {
      current = undefined;
    },
  };
};
