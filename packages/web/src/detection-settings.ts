/**
 * The Detection section: a list of the cameras with live video, one picked
 * and edited at a time. For the picked camera, whether Kestrel looks for
 * people, vehicles, animals and parcels, which of its streams it reads, and
 * the masks and zones drawn over a picture from that stream. A mask is left
 * out of what's watched for motion, such as a road or a tree, and a zone
 * names where something was found, such as Drive. Shapes are drawn a point at
 * a time with taps on the picture, and kept as fractions of it, so they stay
 * put whichever stream is read. Drawing is a mode of its own: it's named
 * while it's on, with Keep and Cancel beside the picture, and Esc leaves it.
 *
 * @module
 */
import {
  detectionLabels,
  type Camera,
  type CameraDetection,
  type DetectionLabel,
  type DetectionPoint,
  type DetectionZone,
} from "@timmo001/kestrel-core";
import { go2rtcPath } from "@timmo001/kestrel-server/api";
import { serverUrl } from "./api.ts";
import { ownLabel } from "./cameras.ts";
import { phArrowCounterClockwise, phPlus, phTrash, phX } from "./icons.ts";
import { shownName } from "./settings-cameras.ts";
import {
  button,
  group,
  marked,
  none,
  type Describe,
} from "./settings-parts.ts";
import { picker } from "./settings-picker.ts";
import {
  detectionChanged,
  type EditState,
  type Mutable,
} from "./settings-state.ts";
import { element } from "./shared.ts";

/** One camera's detection, as the page edits it. */
export type DetectionDraft = Mutable<CameraDetection>;

/** What each label is called on the page. */
const labelNames: Record<DetectionLabel, string> = {
  person: "People",
  vehicle: "Vehicles",
  animal: "Animals",
  parcel: "Parcels",
};

/** A camera's detection when it's first turned on: the small stream, everything, nowhere left out. */
export const newDetection = (camera: string): DetectionDraft => ({
  camera,
  enabled: true,
  stream: "sub",
  labels: detectionLabels,
  masks: [],
  zones: [],
});

/** A picture from one of go2rtc's streams, through the server's own address. */
const frameUrl = (stream: string) =>
  serverUrl(
    `${go2rtcPath.replace(/^\//, "")}api/frame.jpeg?src=${encodeURIComponent(stream)}`,
  ).href;

const svgNamespace = "http://www.w3.org/2000/svg";

const svg = <K extends keyof SVGElementTagNameMap>(tag: K) =>
  document.createElementNS(svgNamespace, tag);

const pointsText = (area: ReadonlyArray<DetectionPoint>) =>
  area.map(([x, y]) => `${x},${y}`).join(" ");

/** The middle of an area, where a zone's name goes. */
const middle = (area: ReadonlyArray<DetectionPoint>): DetectionPoint => [
  area.reduce((sum, [x]) => sum + x, 0) / area.length,
  area.reduce((sum, [, y]) => sum + y, 0) / area.length,
];

const round = (value: number) =>
  Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;

/** What's being drawn: a mask or a zone, and its points so far. */
interface Drawing {
  readonly kind: "mask" | "zone";
  readonly points: Array<DetectionPoint>;
}

export interface DetectionOptions {
  readonly state: EditState;
  readonly describe: Describe;
  /** After every edit, so the page can tell it has something to save. */
  readonly changed: () => void;
}

export interface DetectionSection {
  /** Draws the cameras again, such as after a save or a discard. */
  readonly render: () => void;
  /** Picks a camera by its id, to show its detection. */
  readonly pick: (camera: string) => void;
}

export const detectionSection = (
  container: HTMLElement,
  options: DetectionOptions,
): DetectionSection => {
  const { state, describe } = options;

  const list = picker("Cameras", (camera) => pick(camera));

  let picked: string | undefined;

  /** Ends the drawing of the camera that's shown, so its Esc key stops listening. */
  let leaveDrawing: (() => void) | undefined;

  const live = () => state.cameras.filter((camera) => camera.live !== null);

  const searchPart = element("div");
  const search = element("gw-checkbox");

  const needsDetection = element(
    "gw-alert",
    "Search needs detection on for at least one camera. Until then, nothing new is kept.",
  );

  searchPart.className = "detection-search";
  needsDetection.setAttribute("tone", "warning");
  marked(search, "search");
  searchPart.append(search, needsDetection);

  const showSearch = () => {
    const about = describe("search");

    search.label = about.label;
    search.hint = about.help;
    search.checked = state.search.enabled;
    needsDetection.hidden = state.detection.some((each) => each.enabled);
  };

  search.addEventListener("change", () => {
    state.search = { enabled: search.checked };
  });

  const pickedCamera = () =>
    live().find((camera) => camera.id === picked) ?? live()[0];

  /** The list's rows, with whether each camera detects and has edits. */
  const refresh = () => {
    list.update(
      live().map((camera) => ({
        value: camera.id,
        label: shownName(state, camera.id, ownLabel(camera)),
        hint: state.detection.find((each) => each.camera === camera.id)?.enabled
          ? "Detecting"
          : "Off",
        changed: detectionChanged(state, camera.id),
      })),
      pickedCamera()?.id,
    );
  };

  /** After every edit: the page checks for changes, and the list shows which cameras have them. */
  const changed = () => {
    options.changed();
    refresh();
    showSearch();
  };

  /** One camera's part of the section. */
  const cameraEditor = (camera: Camera) => {
    const own = (part: string) => `detection:${camera.id}${part}`;
    const name = shownName(state, camera.id, ownLabel(camera));
    const power = element("gw-checkbox");
    const body = element("div");
    const section = element("div");

    section.className = "detection-camera";
    body.className = "detection-body";

    power.label = `Detect on ${name}`;
    power.hint = describe(own("")).help;
    marked(power, own(""));
    power.checked =
      state.detection.find((each) => each.camera === camera.id)?.enabled ??
      false;
    section.append(power, body);

    /** What's being drawn, if anything. */
    let drawing: Drawing | undefined;

    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || drawing === undefined) return;

      event.preventDefault();
      event.stopPropagation();
      stopDrawing();
      fill();
    };

    const stopDrawing = () => {
      drawing = undefined;
      window.removeEventListener("keydown", onEscape, { capture: true });
    };

    const startDrawing = (next: Drawing) => {
      drawing = next;
      window.addEventListener("keydown", onEscape, { capture: true });
    };

    leaveDrawing = stopDrawing;

    const fill = () => {
      const entry = state.detection.find((each) => each.camera === camera.id);

      if (entry === undefined || !entry.enabled || camera.live === null) {
        body.replaceChildren();

        return;
      }

      const current = entry;
      const sources = camera.live;

      const stream = element("gw-segmented");

      stream.label = describe(own(":stream")).label;
      marked(stream, own(":stream"));
      stream.options = [
        { value: "sub", label: "Small" },
        { value: "main", label: "Main" },
      ];
      stream.value = current.stream;
      stream.addEventListener("change", () => {
        current.stream = stream.value === "main" ? "main" : "sub";
        changed();
        fill();
      });

      const labelsAbout = describe(own(":labels"));
      const labels = element("gw-row");

      labels.setAttribute("role", "group");
      labels.setAttribute("aria-label", labelsAbout.label);
      labels.append(
        ...detectionLabels.map((label) => {
          const box = element("gw-checkbox");

          box.label = labelNames[label];
          box.checked = current.labels.includes(label);
          box.addEventListener("change", () => {
            current.labels = detectionLabels.filter((each) =>
              each === label ? box.checked : current.labels.includes(each),
            );
            changed();
          });

          return box;
        }),
      );

      // The picture, with the shapes over it in fractions of its size
      const picture = element("div");
      const image = element("img");
      const overlay = svg("svg");

      picture.className = "detection-picture";
      image.alt = `A picture from ${name}`;
      image.src = frameUrl(
        current.stream === "sub" && sources.sub !== null
          ? sources.sub
          : sources.main,
      );
      image.draggable = false;

      // A small stream stretched to the main one's shape shows that way here too
      if (current.stream === "sub" && sources.subRatio !== null) {
        picture.style.aspectRatio = String(sources.subRatio);
      }

      overlay.setAttribute("viewBox", "0 0 1 1");
      overlay.setAttribute("preserveAspectRatio", "none");
      picture.append(image, overlay);

      const drawAreas = () => {
        overlay.replaceChildren(
          ...current.masks.map((mask) => {
            const polygon = svg("polygon");

            polygon.setAttribute("class", "detection-mask");
            polygon.setAttribute("points", pointsText(mask));

            return polygon;
          }),
          ...current.zones.map((zone) => {
            const polygon = svg("polygon");

            polygon.setAttribute("class", "detection-zone");
            polygon.setAttribute("points", pointsText(zone.area));

            return polygon;
          }),
          ...(drawing === undefined
            ? []
            : [
                (() => {
                  const line = svg("polyline");

                  line.setAttribute(
                    "class",
                    `detection-drawing detection-${drawing.kind}`,
                  );
                  line.setAttribute(
                    "points",
                    pointsText([
                      ...drawing.points,
                      ...drawing.points.slice(0, 1),
                    ]),
                  );

                  return line;
                })(),
              ]),
        );

        // Zone names sit over the picture as text, so they don't stretch with it
        for (const old of picture.querySelectorAll(".detection-name")) {
          old.remove();
        }

        for (const zone of current.zones) {
          const [x, y] = middle(zone.area);
          const label = element("span", zone.name);

          label.className = "detection-name";
          label.style.left = `${x * 100}%`;
          label.style.top = `${y * 100}%`;
          picture.append(label);
        }

        for (const [x, y] of drawing?.points ?? []) {
          const dot = element("span");

          dot.className = "detection-name detection-dot";
          dot.style.left = `${x * 100}%`;
          dot.style.top = `${y * 100}%`;
          picture.append(dot);
        }
      };

      picture.addEventListener("click", (event) => {
        if (drawing === undefined) return;

        const box = overlay.getBoundingClientRect();

        drawing.points.push([
          round((event.clientX - box.left) / box.width),
          round((event.clientY - box.top) / box.height),
        ]);
        drawAreas();
        tools();
      });

      // Adding a shape, or the steps of the one being drawn
      const mode = element("gw-alert");
      const toolRow = element("gw-row");

      const tools = () => {
        picture.classList.toggle("drawing", drawing !== undefined);
        mode.hidden = drawing === undefined;

        if (drawing === undefined) {
          const mask = button("Add mask", phPlus);
          const zone = button("Add zone", phPlus);

          mask.addEventListener("click", () => {
            startDrawing({ kind: "mask", points: [] });
            drawAreas();
            tools();
          });
          zone.addEventListener("click", () => {
            startDrawing({ kind: "zone", points: [] });
            drawAreas();
            tools();
          });
          toolRow.replaceChildren(mask, zone);

          return;
        }

        const drawn = drawing;

        const finish = button(
          drawn.kind === "mask" ? "Keep mask" : "Keep zone",
        );

        const undo = button("Undo point", phArrowCounterClockwise);
        const cancel = button("Cancel", phX);

        mode.setAttribute("tone", "info");
        mode.textContent =
          drawn.points.length < 3
            ? `Drawing a ${drawn.kind}: tap the picture at each corner, ${3 - drawn.points.length} more at least. Esc cancels.`
            : `Drawing a ${drawn.kind}: tap for another corner, or keep it. Esc cancels.`;

        finish.setAttribute("variant", "brand");
        finish.setAttribute("appearance", "filled");
        finish.disabled = drawn.points.length < 3;
        undo.disabled = drawn.points.length === 0;

        finish.addEventListener("click", () => {
          if (drawn.kind === "mask") {
            current.masks = [...current.masks, drawn.points];
          } else {
            current.zones = [
              ...current.zones,
              { name: `Zone ${current.zones.length + 1}`, area: drawn.points },
            ];
          }

          stopDrawing();
          changed();
          fill();
        });
        undo.addEventListener("click", () => {
          drawn.points.pop();
          drawAreas();
          tools();
        });
        cancel.addEventListener("click", () => {
          stopDrawing();
          drawAreas();
          tools();
        });
        toolRow.replaceChildren(finish, undo, cancel);
      };

      // Each mask and zone kept, to name a zone or remove one
      const kept = element("div");

      kept.className = "detection-list";

      const removeButton = (what: string, remove: () => void) => {
        const created = button(`Remove ${what}`, phTrash);

        created.setAttribute("appearance", "plain");
        created.setAttribute("labels", "hide");
        created.addEventListener("click", () => {
          remove();
          changed();
          fill();
        });

        return created;
      };

      kept.append(
        ...current.masks.map((_mask, at) => {
          const row = element("gw-row");

          row.setAttribute("nowrap", "");
          row.setAttribute("align", "center");
          row.append(
            element("span", `Mask ${at + 1}`),
            removeButton(`mask ${at + 1}`, () => {
              current.masks = current.masks.filter(
                (_each, index) => index !== at,
              );
            }),
          );

          return row;
        }),
        ...current.zones.map((zone: DetectionZone, at) => {
          const row = element("gw-row");
          const input = element("gw-input");

          row.setAttribute("nowrap", "");
          row.setAttribute("align", "end");
          input.label = `Zone ${at + 1}`;
          input.value = zone.name;
          input.style.flex = "1";
          input.addEventListener("input", () => {
            current.zones = current.zones.map((each, index) =>
              index === at ? { name: input.value, area: each.area } : each,
            );
            drawAreas();
          });
          row.append(
            input,
            removeButton(`zone ${zone.name}`, () => {
              current.zones = current.zones.filter(
                (_each, index) => index !== at,
              );
            }),
          );

          return row;
        }),
      );

      const areasAbout = describe(own(":areas"));

      drawAreas();
      tools();
      body.replaceChildren(
        stream,
        marked(
          group(labelsAbout.label, labelsAbout.help, labels),
          own(":labels"),
        ),
        marked(
          group(
            areasAbout.label,
            areasAbout.help,
            mode,
            picture,
            toolRow,
            kept,
          ),
          own(":areas"),
        ),
      );
    };

    power.addEventListener("change", () => {
      const existing = state.detection.find(
        (each) => each.camera === camera.id,
      );

      if (power.checked && existing === undefined) {
        state.detection.push(newDetection(camera.id));
      } else if (existing !== undefined) {
        existing.enabled = power.checked;
      }

      stopDrawing();
      changed();
      fill();
    });

    fill();

    return section;
  };

  const draw = () => {
    leaveDrawing?.();
    leaveDrawing = undefined;

    const camera = pickedCamera();

    picked = camera?.id;
    showSearch();

    if (camera === undefined) {
      container.replaceChildren(
        searchPart,
        none("The cameras show here once their sources connect."),
      );

      return;
    }

    container.replaceChildren(searchPart, list.frame);
    refresh();
    list.editor.replaceChildren(cameraEditor(camera));
  };

  const pick = (camera: string) => {
    if (camera === picked) return;

    picked = camera;
    draw();
  };

  return { render: draw, pick };
};
