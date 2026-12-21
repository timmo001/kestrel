/**
 * The Recording section: the cameras the server records itself, how long it
 * keeps what it records and where, and how much of the machine background
 * work, such as copying recordings from sources, may take.
 *
 * @module
 */
import { hoursText, limitRanges } from "@timmo001/kestrel-core";
import { ownLabel } from "./cameras.ts";
import { shownName } from "./settings-cameras.ts";
import {
  group,
  marked,
  none,
  settingRow,
  type Describe,
} from "./settings-parts.ts";
import type { EditState } from "./settings-state.ts";
import { element } from "./shared.ts";

export interface RecordingOptions {
  readonly state: EditState;
  readonly describe: Describe;
}

export interface RecordingSection {
  /** Draws the recording settings again, such as after a save or a discard. */
  readonly render: () => void;
}

/** A count of hours in words, such as `7 days`. */
const hoursHint = (value: number) =>
  Number.isInteger(value) && value >= 1
    ? hoursText(value)
    : "A whole number of hours, 1 or more";

export const recordingSection = (
  container: HTMLElement,
  options: RecordingOptions,
): RecordingSection => {
  const { state, describe } = options;

  /**
   * A whole-number field in a setting row, writing what's typed through
   * `set`; the page checks its range before a save, and the field's hint says
   * what the value comes to.
   */
  const numberRow = (
    id: string,
    hint: (value: number) => string,
    value: number,
    set: (value: number) => void,
  ) => {
    const about = describe(id);
    const input = element("gw-input");

    input.label = about.label;
    input.labelHidden = true;
    input.type = "number";
    input.inputmode = "numeric";
    input.value = String(value);
    input.hint = hint(value);
    input.addEventListener("input", () => {
      const typed = Number(input.value);

      set(typed);
      input.hint = hint(typed);
    });

    return settingRow(about, id, input);
  };

  const limitRow = (
    id: string,
    key: keyof typeof limitRanges,
    hint: (value: number) => string,
  ) => {
    const range = limitRanges[key];

    return numberRow(
      id,
      (value) =>
        value >= range.minimum && value <= range.maximum
          ? hint(value)
          : `From ${range.minimum} to ${range.maximum}`,
      state.recording.limits[key],
      (value) => {
        state.recording.limits = { ...state.recording.limits, [key]: value };
      },
    );
  };

  const render = () => {
    const { recording } = state;

    // Only a camera with live video can be recorded, so the rest aren't offered
    const picks = state.cameras.flatMap((camera) => {
      if (camera.live === null && !recording.cameras.includes(camera.id)) {
        return [];
      }

      const box = element("gw-checkbox");

      box.label = shownName(state, camera.id, ownLabel(camera));
      box.checked = recording.cameras.includes(camera.id);
      box.addEventListener("change", () => {
        recording.cameras = box.checked
          ? [...recording.cameras, camera.id]
          : recording.cameras.filter((id) => id !== camera.id);
      });

      return [box];
    });

    const folderAbout = describe("folder");
    const folder = element("gw-input");

    folder.label = folderAbout.label;
    folder.labelHidden = true;
    folder.monospace = true;
    folder.placeholder = "The server's own";
    folder.value = recording.folder ?? "";
    folder.addEventListener("input", () => {
      const typed = folder.value.trim();

      recording.folder = typed === "" ? null : typed;
    });

    const camerasAbout = describe("recording-cameras");
    const cameras = element("gw-grid");

    cameras.style.setProperty("--gw-grid-min", "16rem");
    cameras.append(...picks);

    container.replaceChildren(
      marked(
        group(
          camerasAbout.label,
          camerasAbout.help,
          ...(picks.length === 0
            ? [none("The cameras show here once their sources connect.")]
            : [cameras]),
        ),
        "recording-cameras",
      ),
      group(
        "Keeping recordings",
        "The oldest go first. Past the disk share, what's furthest through its own hours goes first.",
        numberRow(
          "continuous-hours",
          hoursHint,
          recording.continuousHours,
          (value) => {
            recording.continuousHours = value;
          },
        ),
        numberRow("clip-hours", hoursHint, recording.clipHours, (value) => {
          recording.clipHours = value;
        }),
        numberRow(
          "disk-share",
          (value) =>
            value >= 1 && value <= 90
              ? `Up to ${value}% of the disk, always leaving 5% free`
              : "A percentage from 1 to 90",
          recording.diskShare,
          (value) => {
            recording.diskShare = value;
          },
        ),
        settingRow(folderAbout, "folder", folder),
      ),
      group(
        "Background work",
        "Copying recordings from sources and clearing out old ones wait while the machine or the server is past any of these. Live view and recording never wait. Activity shows how they're getting on.",
        limitRow(
          "copy-rate",
          "copyRate",
          (value) => `Copies read up to ${value} MB a second`,
        ),
        limitRow(
          "memory-free",
          "memoryFree",
          (value) =>
            `Waits while under ${value}% of the machine's memory is free`,
        ),
        limitRow(
          "memory-limit",
          "memoryLimit",
          (value) =>
            `Waits while the server, go2rtc and ffmpeg use over ${value} MB`,
        ),
        limitRow(
          "cpu-share",
          "cpuShare",
          (value) => `Waits while the server uses over ${value}% of the CPU`,
        ),
      ),
    );
  };

  return { render };
};
