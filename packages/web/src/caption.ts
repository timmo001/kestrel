/**
 * A camera's name over its Live tile. It sits in the black space around the
 * picture where it fits there, above it or beside it, and over the picture's
 * corner only where the picture fills the space. It doesn't go below, where a
 * camera's other view sits. A press on it hides every name, until toggled back
 * from the control bar or by key.
 */
import { element } from "./shared.ts";

/** A box on the page, in pixels from the viewport's top left. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Where around the picture a caption goes. */
export type CaptionSide = "above" | "after" | "before";

/** Where a caption goes: its side, its top left and the width it wraps at. */
export interface CaptionSpot {
  readonly side: CaptionSide;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

/** A caption's size laid out for a side and wrapped at a width. */
export type MeasureCaption = (
  side: CaptionSide,
  width: number,
) => { readonly width: number; readonly height: number };

export interface SpotOptions {
  /** The space kept between the caption, the picture and the area's edges. */
  readonly gap: number;
  /** The narrowest space beside the picture worth wrapping the caption in. */
  readonly narrowest: number;
}

/** The sides tried, in order: above first, as the caption has been at the top. */
const sides: ReadonlyArray<CaptionSide> = ["above", "after", "before"];

/**
 * Where in `area` a caption fits clear of `picture`, or nothing when the
 * picture leaves no room for it, so it goes over the picture.
 */
export const captionSpot = (
  area: Box,
  picture: Box,
  measure: MeasureCaption,
  { gap, narrowest }: SpotOptions,
): CaptionSpot | undefined => {
  const bands: Record<CaptionSide, number> = {
    above: picture.top - area.top,
    after: area.right - picture.right,
    before: picture.left - area.left,
  };

  for (const side of sides) {
    const band = bands[side];
    const above = side === "above";
    const width = (above ? area.right - area.left : band) - 2 * gap;

    if (band <= gap || width < narrowest) continue;

    const size = measure(side, width);

    if (above) {
      if (size.height + gap > band) continue;

      // Lined up with the picture's end, as it was in its corner
      const left = Math.max(
        area.left + gap,
        Math.min(picture.right, area.right - gap) - size.width,
      );

      return { side, left, top: area.top + (band - size.height) / 2, width };
    }

    if (size.width > width || size.height > area.bottom - area.top - 2 * gap) {
      continue;
    }

    // Level with the picture's top, kept inside the area
    const top = Math.min(
      Math.max(picture.top, area.top + gap),
      area.bottom - gap - size.height,
    );

    const left =
      side === "after" ? picture.right + gap : picture.left - gap - size.width;

    return { side, left, top, width };
  }

  return undefined;
};

/**
 * Where a picture shows in `shown`, an element drawing it whole at `size`
 * and moved or scaled by the zoom, cut to the box it's seen through. Nothing
 * while it's not drawn; its whole box until its size is known.
 */
export const pictureBox = (
  shown: Element,
  size: { readonly width: number; readonly height: number },
  through: Element,
): Box | undefined => {
  const box = shown.getBoundingClientRect();
  const clip = through.getBoundingClientRect();

  if (box.width === 0 || box.height === 0) return undefined;

  const scale =
    size.width > 0 && size.height > 0
      ? Math.min(box.width / size.width, box.height / size.height)
      : undefined;

  const width = scale === undefined ? box.width : size.width * scale;
  const height = scale === undefined ? box.height : size.height * scale;
  const left = Math.max(box.left + (box.width - width) / 2, clip.left);
  const top = Math.max(box.top + (box.height - height) / 2, clip.top);
  const right = Math.min(left + width, clip.right);
  const bottom = Math.min(top + height, clip.bottom);

  return right > left && bottom > top
    ? { left, top, right, bottom }
    : undefined;
};

/** The space a caption's positioned in, inside its padding, which keeps it clear of a phone's corners. */
const areaOf = (area: HTMLElement): Box => {
  const box = area.getBoundingClientRect();
  const style = getComputedStyle(area);

  return {
    left: box.left + Number.parseFloat(style.paddingLeft),
    top: box.top + Number.parseFloat(style.paddingTop),
    right: box.right - Number.parseFloat(style.paddingRight),
    bottom: box.bottom - Number.parseFloat(style.paddingBottom),
  };
};

/** Back over the picture, in its corner, as the styles put it. */
const overPicture = (caption: HTMLElement) => {
  delete caption.dataset.side;
  caption.style.removeProperty("left");
  caption.style.removeProperty("top");
  caption.style.removeProperty("max-inline-size");
};

/**
 * Puts a caption clear of the picture it's over, given where that shows, or
 * over it in its corner where it leaves no room.
 */
export const placeCaption = (
  caption: HTMLElement,
  picture: Box | undefined,
) => {
  const area = caption.offsetParent;

  if (!(area instanceof HTMLElement) || picture === undefined) {
    overPicture(caption);

    return;
  }

  const rem = Number.parseFloat(
    getComputedStyle(document.documentElement).fontSize,
  );

  const spot = captionSpot(
    areaOf(area),
    picture,
    (side, width) => {
      caption.dataset.side = side;
      caption.style.left = "0";
      caption.style.top = "0";
      caption.style.maxInlineSize = `${width}px`;

      const { width: across, height } = caption.getBoundingClientRect();

      return { width: across, height };
    },
    { gap: rem / 2, narrowest: rem * 5 },
  );

  if (spot === undefined) {
    overPicture(caption);

    return;
  }

  // From the area's padding box, which it's positioned in
  const origin = area.getBoundingClientRect();

  caption.dataset.side = spot.side;
  caption.style.left = `${spot.left - origin.left - area.clientLeft}px`;
  caption.style.top = `${spot.top - origin.top - area.clientTop}px`;
  caption.style.maxInlineSize = `${spot.width}px`;
};

/**
 * Runs `run` once in the next frame however many times it's asked for
 * before then, so a burst of changes places the captions once.
 */
export const eachFrame = (run: () => void) => {
  let asked = false;

  return () => {
    if (asked) return;

    asked = true;

    requestAnimationFrame(() => {
      asked = false;
      run();
    });
  };
};

/** The key that shows or hides the captions. */
export const captionKey = "d";

/**
 * The button a camera's `name` is, which `onPress` hides. A press on it does
 * only that: it doesn't pick, play or pause the camera under it.
 */
export const captionButton = (name: string, onPress: () => void) => {
  const button = element("button", name);

  button.type = "button";
  button.className = "caption-button";
  button.title = `Hide the camera labels (${captionKey.toUpperCase()})`;
  button.setAttribute("aria-keyshortcuts", captionKey);

  for (const type of ["pointerdown", "pointerup", "click", "dblclick"]) {
    button.addEventListener(type, (event) => event.stopPropagation());
  }

  button.addEventListener("click", onPress);

  return button;
};

/** Shows a player's captions, or hides them. */
export const showCaptions = (player: HTMLElement, shown: boolean) => {
  player.toggleAttribute("data-captions-hidden", !shown);
};
