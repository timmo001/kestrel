/**
 * What the Settings sections share: making buttons, groups and setting rows,
 * marking a control as one a search can find, and the question a risky press
 * asks first, in a popover by the button.
 *
 * @module
 */
import { element } from "./shared.ts";
import type { Setting } from "./settings-sections.ts";

/** What a control is called and says, from the catalogue, so a search matches the page. */
export type Describe = (id: string) => Pick<Setting, "label" | "help">;

/** Marks `control` as the setting `id`, which a search jumps to. */
export const marked = <E extends HTMLElement>(control: E, id: string) => {
  control.dataset["find"] = id;

  return control;
};

export const button = (
  text: string,
  icon?: string,
  variant: "neutral" | "danger" = "neutral",
) => {
  const created = element("gw-button", text);

  if (icon !== undefined) created.setAttribute("icon", icon);

  created.setAttribute("appearance", "outlined");
  created.setAttribute("variant", variant);

  return created;
};

/** Fields in columns that wrap, each at least 16rem wide. */
export const fieldGrid = (fields: ReadonlyArray<HTMLElement>) => {
  const grid = element("gw-grid");

  grid.style.setProperty("--gw-grid-min", "16rem");
  grid.append(...fields);

  return grid;
};

/** A part of a section: a heading, a line on what it's for, and its controls. */
export const group = (
  heading: string,
  description: string,
  ...content: ReadonlyArray<HTMLElement>
) => {
  const section = element("section");
  const intro = element("div");

  section.className = "settings-group";
  intro.append(element("h3", heading));

  if (description !== "") intro.append(element("p", description));

  section.append(intro, ...content);

  return section;
};

/** A setting's name and description beside its control, found by search as `id`. */
export const settingRow = (
  about: Pick<Setting, "label" | "help">,
  id: string,
  ...controls: ReadonlyArray<HTMLElement>
) => {
  const row = element("gw-setting-row");

  row.heading = about.label;
  row.description = about.help;
  row.append(...controls);

  return marked(row, id);
};

/** A paragraph that says nothing is here yet. */
export const none = (text: string) => {
  const note = element("p", text);

  note.className = "settings-none";

  return note;
};

/** What a press asks before it goes ahead. */
export interface Asking {
  readonly heading: string;
  readonly text: string;
  /** The danger button, such as `Discard` or `Remove`. */
  readonly label: string;
  readonly run: () => void;
}

/**
 * The question a risky press asks first, in one popover that opens by the
 * button pressed (a bottom sheet on a phone), and runs the action only when
 * its danger button closed it. Closing any other way, with the close button
 * or Esc, cancels.
 */
export const confirmation = (host: HTMLElement) => {
  const popover = element("gw-popover");
  const text = element("p");
  const confirm = element("gw-button");
  let asking: Asking | undefined;

  popover.confirm = true;
  confirm.slot = "actions";
  confirm.setAttribute("size", "small");
  confirm.setAttribute("variant", "danger");
  confirm.setAttribute("value", "confirm");
  popover.append(text, confirm);
  host.append(popover);

  popover.addEventListener("close", () => {
    const answered = asking;

    asking = undefined;

    if (popover.returnValue === "confirm") answered?.run();
  });

  return {
    /** Asks at `anchor`, or in the middle without one. */
    ask: (question: Asking, anchor?: Element) => {
      asking = question;
      popover.setAttribute("heading", question.heading);
      text.textContent = question.text;
      confirm.textContent = question.label;
      popover.show(anchor);
    },
    /** Whether a question is waiting for its answer. */
    get asking() {
      return asking !== undefined;
    },
  };
};

export type Confirmation = ReturnType<typeof confirmation>;

/** The anchor to ask at for the press that came from `event`. */
export const anchorOf = (event: Event) =>
  event.currentTarget instanceof Element ? event.currentTarget : undefined;
