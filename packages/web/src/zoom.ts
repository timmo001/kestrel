/**
 * The picture zoom Live and Recordings share. Each camera's picture is fitted
 * whole, fills its tile, or is zoomed on from either, 25% at a time: the
 * picked camera's from the buttons and keys, or the one under the pointer
 * with Ctrl and the wheel or a pinch. A picture bigger than its tile, filled
 * or zoomed, moves around by dragging, unless its camera is being steered,
 * which takes the drag. Groundwork's `zoomPicture` does each tile's zoom; this
 * holds one per tile, keeps each camera's view in the page's map and drives
 * the buttons. The page holds each camera's zoom, so it decides whether it's
 * kept: Live keeps it, Recordings doesn't.
 */
import {
  on,
  pictureZooms,
  wholePicture,
  zoomPicture,
  type PictureView,
  type PictureZoom as TileZoom,
} from "@timmo001/groundwork-ui";
import { phArrowsInSimple, phArrowsOutSimple } from "./icons.ts";

export type { PictureView };

/** How near two zooms are to count as the same, such as Fill and 100%. */
const zoomSlack = 0.01;

/** A camera's tile, as the zoom sees it. */
export interface ZoomTile {
  readonly id: string;
  readonly figure: HTMLElement;
  /** What moves and scales with the zoom, such as its video and held frame. */
  readonly parts: ReadonlyArray<HTMLElement>;
  /** Its picture's size as drawn whole, or nothing across until it's known. */
  readonly size: () => { readonly width: number; readonly height: number };
}

export interface ZoomOptions {
  readonly tiles: () => ReadonlyArray<ZoomTile>;
  /** The picked camera's tile, which the buttons and keys act on. */
  readonly picked: () => ZoomTile | undefined;
  /** Each camera's zoom by its id, held by the page. */
  readonly views: () => Map<string, PictureView>;
  readonly zoomOut: HTMLElementTagNameMap["gw-button"] | null;
  /** Shows the zoom, and goes back to the whole picture. */
  readonly zoomFit: HTMLElementTagNameMap["gw-button"] | null;
  readonly zoomIn: HTMLElementTagNameMap["gw-button"] | null;
  /** Fit or Fill, for the picked camera. */
  readonly fit: HTMLElementTagNameMap["gw-segmented"] | null;
  /** The wheel or a drag on a tile changed its zoom, which can pick it. */
  readonly onPick?: (tile: ZoomTile) => void;
  /** Whether a gesture on a tile steers its camera instead, so the zoom steps aside. */
  readonly steers?: (tile: ZoomTile, gesture: "drag" | "wheel") => boolean;
  /** A zoom changed, for the page to keep. */
  readonly onChange?: () => void;
  /** Whether the page leaves zoom out, so the wheel and drags pass by. */
  readonly off?: () => boolean;
}

export interface PictureZoom {
  /** Shows each picture at its zoom, and the controls to match. */
  readonly show: () => void;
  /** Zooms the picked camera a step in or out. */
  readonly step: (by: -1 | 1) => void;
  /** Back to the picked camera's whole picture. */
  readonly whole: () => void;
  /** Fills the picked camera's tile, or fits it whole again. */
  readonly toggleFill: () => void;
}

/** A tile's zoom, with what it was last given from the page's views. */
interface Held {
  readonly zoom: TileZoom;
  tile: ZoomTile;
  /** The view in the page's map that the zoom last matched. */
  last: PictureView;
}

/** Wires the zoom for a page's tiles and controls. */
export const pictureZoom = (options: ZoomOptions): PictureZoom => {
  const { zoomOut, zoomFit, zoomIn, fit } = options;

  const held = new Map<HTMLElement, Held>();

  /** Set while the zoom is made to match the page's views, which isn't a change. */
  let matching = false;

  /** A camera's view in the page's map, each picture starting whole. */
  const viewOf = (tile: ZoomTile) => {
    const found = options.views().get(tile.id);

    if (found !== undefined) return found;

    options.views().set(tile.id, wholePicture);

    return wholePicture;
  };

  /** A tile's zoom, made on first need. */
  const heldOf = (tile: ZoomTile) => {
    const found = held.get(tile.figure);

    if (found === undefined) {
      const view = viewOf(tile);

      // The tile and its view exist before the zoom does, as the zoom asks
      // for the tile's size while it's being made; the zoom is added to the
      // same object after, so what the zoom reads stays current
      const place = { tile, last: view };

      const made: Held = Object.assign(place, {
        zoom: zoomPicture(tile.figure, {
          parts: () => place.tile.parts,
          size: () => place.tile.size(),
          view,
          stepsAside: (gesture) =>
            options.off?.() === true ||
            options.steers?.(
              place.tile,
              gesture === "wheel" ? "wheel" : "drag",
            ) === true,
          onChange: (next) => {
            if (matching) return;

            options.views().set(place.tile.id, next);
            place.last = next;
            showControls();

            if (options.picked()?.figure !== place.tile.figure) {
              options.onPick?.(place.tile);
            }

            options.onChange?.();
          },
        }),
      });

      held.set(tile.figure, made);

      return made;
    }

    found.tile = tile;

    // The page's views changed under it, such as another camera or layout
    const view = viewOf(tile);

    if (view !== found.last) {
      matching = true;
      found.zoom.set(view);
      matching = false;
      found.last = view;
    }

    return found;
  };

  const pickedHeld = () => {
    const tile = options.picked();

    return tile === undefined ? undefined : heldOf(tile);
  };

  /**
   * Whether the picked camera covers its tile: filled, or zoomed in as far
   * or further. Whole, a picture the tile's own shape only fits it.
   */
  const filled = () => {
    const found = pickedHeld();

    if (found === undefined) return false;

    const { scale, fillScale } = found.zoom.place();

    const zoomedIn =
      found.zoom.view().level === "fill" || scale > 1 + zoomSlack;

    return zoomedIn && scale > fillScale - zoomSlack;
  };

  const showControls = () => {
    const found = pickedHeld();
    const scale = found === undefined ? 1 : found.zoom.place().scale;

    if (fit !== null) fit.value = filled() ? "fill" : "fit";

    if (zoomFit !== null) {
      zoomFit.textContent = `${Math.round(scale * 100)}%`;
      zoomFit.disabled = scale <= 1;
    }

    if (zoomOut !== null) zoomOut.disabled = scale <= 1;

    if (zoomIn !== null) {
      zoomIn.disabled =
        found === undefined || scale >= (pictureZooms.at(-1) ?? 1);
    }
  };

  const show = () => {
    const tiles = options.tiles();

    // A tile that's gone stops listening
    for (const [figure, each] of held) {
      if (!tiles.some((tile) => tile.figure === figure)) {
        each.zoom.stop();
        held.delete(figure);
      }
    }

    for (const tile of tiles) heldOf(tile).zoom.show();

    showControls();
  };

  /** Fills the picked camera's tile, or fits it whole, from the middle. */
  const setFill = (next: boolean) => {
    pickedHeld()?.zoom.set({
      level: next ? "fill" : 1,
      pan: { x: 0, y: 0 },
    });
  };

  zoomIn?.addEventListener("click", () => pickedHeld()?.zoom.step(1));
  zoomOut?.addEventListener("click", () => pickedHeld()?.zoom.step(-1));
  zoomFit?.addEventListener("click", () => pickedHeld()?.zoom.to(1));

  if (fit !== null) {
    fit.options = [
      {
        value: "fit",
        label: "Fit",
        icon: phArrowsInSimple,
        hint: "Fit: the picked camera's whole picture (Z)",
      },
      {
        value: "fill",
        label: "Fill",
        icon: phArrowsOutSimple,
        hint: "Fill: the picked camera zoomed to its tile (Z)",
      },
    ];
    fit.setAttribute("aria-keyshortcuts", "z");
    on(fit, "change", () => setFill(fit.value === "fill"));
  }

  return {
    show,
    step: (by) => pickedHeld()?.zoom.step(by),
    whole: () => pickedHeld()?.zoom.to(1),
    toggleFill: () => setFill(!filled()),
  };
};
