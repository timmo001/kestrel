/**
 * The caption over the cameras, such as Live's camera name or the recording
 * Recordings plays. It sits in the black space around the picture where it
 * fits there, above it, beside it a part per line, or below it, and over the
 * picture's corner only where the picture fills the space. A press on it
 * hides it: down to an icon in its place on Recordings, or off the tiles on
 * Live until toggled back from the control bar or by key.
 */
import { phSubtitles } from "./icons.ts";
import { element } from "./shared.ts";

/** A box on the page, in pixels from the viewport's top left. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Where around the picture a caption goes. */
export type CaptionSide = "above" | "after" | "before" | "below";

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
  /** Whether the space below the picture is free, not under the controls. */
  readonly below: boolean;
  /** What it mustn't cover in the area, such as the controls' tab. */
  readonly avoid?: ReadonlyArray<Box>;
}

const overlaps = (one: Box, other: Box) =>
  one.left < other.right &&
  other.left < one.right &&
  one.top < other.bottom &&
  other.top < one.bottom;

/** The sides tried, in order: above first, as the caption has been at the top. */
const sides: ReadonlyArray<CaptionSide> = ["above", "after", "before", "below"];

/**
 * Where in `area` a caption fits clear of `picture`, or nothing when the
 * picture leaves no room for it, so it goes over the picture.
 */
export const captionSpot = (
  area: Box,
  picture: Box,
  measure: MeasureCaption,
  { gap, narrowest, below, avoid = [] }: SpotOptions,
): CaptionSpot | undefined => {
  const bands: Record<CaptionSide, number> = {
    above: picture.top - area.top,
    after: area.right - picture.right,
    before: picture.left - area.left,
    below: below ? area.bottom - picture.bottom : 0,
  };

  const clear = (
    left: number,
    top: number,
    size: { width: number; height: number },
  ) =>
    !avoid.some((box) =>
      overlaps(
        { left, top, right: left + size.width, bottom: top + size.height },
        box,
      ),
    );

  for (const side of sides) {
    const band = bands[side];
    const across = side === "above" || side === "below";
    const width = (across ? area.right - area.left : band) - 2 * gap;

    if (band <= gap || width < narrowest) continue;

    const size = measure(side, width);

    if (across) {
      if (size.height + gap > band) continue;

      // Lined up with the picture's end, as it was in its corner
      const left = Math.max(
        area.left + gap,
        Math.min(picture.right, area.right - gap) - size.width,
      );

      const top =
        (side === "above" ? area.top : picture.bottom) +
        (band - size.height) / 2;

      if (!clear(left, top, size)) continue;

      return { side, left, top, width };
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

    if (!clear(left, top, size)) continue;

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

/** Where `controls` start down the page, as laid out, however they're slid away. */
const topOf = (controls: HTMLElement) => {
  const parent = controls.offsetParent;

  return parent === null
    ? controls.getBoundingClientRect().top
    : parent.getBoundingClientRect().top +
        parent.clientTop +
        controls.offsetTop;
};

/**
 * Puts a caption clear of the pictures it's over, given where each shows,
 * or over them in its corner where they leave no room. `below` says whether
 * the space under them is free, and `controls`, over the picture, are kept
 * clear of with their tab above them, shown or not, so it stays put.
 */
export const placeCaption = (
  caption: HTMLElement,
  pictures: ReadonlyArray<Box | undefined>,
  below: boolean,
  controls?: HTMLElement,
) => {
  const area = caption.offsetParent;
  const shown = pictures.filter((picture) => picture !== undefined);

  if (!(area instanceof HTMLElement) || shown.length === 0) {
    overPicture(caption);

    return;
  }

  // Several cameras' pictures are kept clear of as one
  const picture: Box = {
    left: Math.min(...shown.map((each) => each.left)),
    top: Math.min(...shown.map((each) => each.top)),
    right: Math.max(...shown.map((each) => each.right)),
    bottom: Math.max(...shown.map((each) => each.bottom)),
  };

  const rem = Number.parseFloat(
    getComputedStyle(document.documentElement).fontSize,
  );

  const space = areaOf(area);
  const gap = rem / 2;
  const floor = controls === undefined ? space.bottom : topOf(controls) - gap;

  // The tab at the controls' end that shows or opens them, a finger's reach
  // tall and about as wide as the handle that stands in for it
  const handle = controls?.parentElement?.querySelector(
    ":scope > .gw-overlay-handle",
  );

  const tab: Box = {
    left:
      space.right -
      Math.max(
        handle instanceof HTMLElement ? handle.offsetWidth : 0,
        rem * 4,
      ) -
      gap,
    top: floor - rem * 2.75,
    right: space.right,
    bottom: floor,
  };

  const spot = captionSpot(
    { ...space, bottom: Math.min(space.bottom, floor) },
    picture,
    (side, width) => {
      caption.dataset.side = side;
      caption.style.left = "0";
      caption.style.top = "0";
      caption.style.maxInlineSize = `${width}px`;

      const { width: across, height } = caption.getBoundingClientRect();

      return { width: across, height };
    },
    {
      gap,
      narrowest: rem * 5,
      below,
      avoid: controls === undefined ? [] : [tab],
    },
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

/** The key that shows or hides the captions, on both players. */
export const captionKey = "d";

/** Names a caption's button for what a press on it does. */
const showLabel = (button: HTMLButtonElement, shown: boolean) => {
  const label = shown ? "Hide the caption" : "Show the caption";

  button.title = `${label} (${captionKey.toUpperCase()})`;

  // Shown, its text names it; hidden, it's an icon with no text
  if (shown) button.removeAttribute("aria-label");
  else button.setAttribute("aria-label", label);
};

/** A caption's button: what it says, or its icon while hidden. */
export interface CaptionButton {
  readonly button: HTMLButtonElement;
  /** Shows these parts, such as the camera, day and times, apart. */
  readonly show: (parts: ReadonlyArray<string>) => void;
}

/**
 * The button a caption is, which `onPress` hides or shows. A press on it does
 * only that: it doesn't pick, play or pause the camera under it.
 */
export const captionButton = (onPress: () => void): CaptionButton => {
  const button = element("button");
  const text = element("span");
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  const path = document.createElementNS(namespace, "path");

  button.type = "button";
  button.className = "caption-button";
  button.setAttribute("aria-keyshortcuts", captionKey);
  text.className = "caption-text";
  icon.classList.add("caption-icon");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  path.setAttribute("d", phSubtitles);
  icon.append(path);
  button.append(text, icon);
  showLabel(button, true);

  for (const type of ["pointerdown", "pointerup", "click", "dblclick"]) {
    button.addEventListener(type, (event) => event.stopPropagation());
  }

  button.addEventListener("click", onPress);

  return {
    button,
    show: (parts) =>
      text.replaceChildren(...parts.map((part) => element("span", part))),
  };
};

/** Shows a player's captions, or hides each down to its icon. */
export const showCaptions = (player: HTMLElement, shown: boolean) => {
  player.toggleAttribute("data-captions-hidden", !shown);

  for (const button of player.querySelectorAll("button.caption-button")) {
    if (button instanceof HTMLButtonElement) showLabel(button, shown);
  }
};
