/**
 * The list of a section's sources or cameras beside the one being edited, and
 * a menu above it where there is no room, as Upkeep's Coordinators does: one
 * at a time, so a section never stacks every editor and every live picture
 * down the page.
 *
 * @module
 */
import { element } from "./shared.ts";

/** One source or camera to pick. */
export interface PickItem {
  readonly value: string;
  readonly label: string;
  /** A line under its label, such as its kind. */
  readonly hint?: string;
  /** Whether it has edits that aren't saved. */
  readonly changed: boolean;
  /** What a search marks it as. */
  readonly find?: string;
}

export interface Picker {
  /** The list and menu, then the editor's place, in one frame that decides which of the two shows. */
  readonly frame: HTMLElement;
  /** Where the picked one's editor goes. */
  readonly editor: HTMLElement;
  readonly update: (
    items: ReadonlyArray<PickItem>,
    picked: string | undefined,
  ) => void;
}

/** A picker that tells `pick` which item was chosen. */
export const picker = (
  label: string,
  pick: (value: string) => void,
): Picker => {
  const frame = element("div");
  const list = element("div");
  const menu = element("gw-select");
  const editor = element("div");

  frame.className = "settings-pick";
  list.className = "settings-picker";
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", label);
  menu.className = "settings-menu";
  menu.label = label;
  editor.className = "settings-editor";
  frame.append(list, menu, editor);

  menu.addEventListener("change", () => {
    if (menu.value !== "") pick(menu.value);
  });

  return {
    frame,
    editor,
    update: (items, picked) => {
      list.replaceChildren(
        ...items.map((item) => {
          const row = element("button");
          const title = element("span", item.label);
          const end = element("span");

          row.type = "button";
          row.className = "settings-row";
          row.dataset["pick"] = item.value;
          row.setAttribute("aria-current", String(item.value === picked));
          title.className = "title";
          end.className = "end";

          if (item.find !== undefined) row.dataset["find"] = item.find;

          if (item.changed) {
            const dot = element("gw-dot");

            dot.setAttribute("tone", "accent");
            dot.setAttribute("label", "Unsaved changes");
            end.append(dot);
          }

          row.append(title);

          if (item.hint !== undefined) {
            const hint = element("span", item.hint);

            hint.className = "hint";
            row.append(hint);
          }

          row.append(end);
          row.addEventListener("click", () => pick(item.value));

          return row;
        }),
      );
      menu.options = items.map((item) => ({
        value: item.value,
        label: item.changed ? `${item.label} (unsaved)` : item.label,
      }));
      menu.value = picked ?? "";
    },
  };
};
