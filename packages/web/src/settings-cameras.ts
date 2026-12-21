/**
 * The Cameras section: the order cameras show in, dragged or moved with the
 * arrow keys, and for each camera the name you give it across the app and
 * whether it's shown. One that's off keeps its name and recordings, but has
 * no live video and isn't recorded.
 *
 * @module
 */
import { ownLabel } from "./cameras.ts";
import {
  group,
  marked,
  none,
  settingRow,
  type Describe,
} from "./settings-parts.ts";
import type { EditState } from "./settings-state.ts";
import { element } from "./shared.ts";

export interface CamerasOptions {
  readonly state: EditState;
  readonly describe: Describe;
}

export interface CamerasSection {
  /** Draws the cameras again, such as after a save or a discard. */
  readonly render: () => void;
}

/** A camera's name as the pages show it: the one you gave it, else its own. */
export const shownName = (state: EditState, id: string, own: string) =>
  state.labels.get(id)?.trim() || own;

export const camerasSection = (
  container: HTMLElement,
  options: CamerasOptions,
): CamerasSection => {
  const { state, describe } = options;

  const render = () => {
    if (state.cameras.length === 0) {
      container.replaceChildren(
        none("The cameras show here once their sources connect."),
      );

      return;
    }

    const orderAbout = describe("camera-order");
    const order = element("gw-sortable");

    order.label = orderAbout.label;
    marked(order, "camera-order");
    // The server lists cameras in their order already
    order.items = state.cameras.map((camera) => ({
      value: camera.id,
      label: shownName(state, camera.id, ownLabel(camera)),
      description:
        state.drafts.find((source) => source.id === camera.source)?.name ??
        camera.source,
    }));
    order.addEventListener("change", () => {
      state.order = order.items.map((item) => item.value);
    });

    const rows = state.cameras.map((camera) => {
      const input = element("gw-input");
      const power = element("gw-checkbox");
      const controls = element("div");

      input.label = `${ownLabel(camera)}'s name`;
      input.labelHidden = true;
      input.placeholder = camera.name;
      input.value = state.labels.get(camera.id) ?? "";
      input.addEventListener("input", () =>
        state.labels.set(camera.id, input.value),
      );

      // Off keeps the camera's name and recordings, but shows no live video
      power.label = `Show ${ownLabel(camera)}`;
      power.checked = !state.off.has(camera.id);
      power.addEventListener("change", () => {
        if (power.checked) state.off.delete(camera.id);
        else state.off.add(camera.id);
      });

      controls.className = "settings-camera";
      controls.append(input, power);

      return settingRow(
        describe(`camera:${camera.id}`),
        `camera:${camera.id}`,
        controls,
      );
    });

    container.replaceChildren(
      group(orderAbout.label, orderAbout.help, order),
      group(
        "Names and which are shown",
        "What each camera shows as across the app, and whether it's on. Leave a name empty to use its own. One that's off has no live video and isn't recorded.",
        ...rows,
      ),
    );
  };

  return { render };
};
