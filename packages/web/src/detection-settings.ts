/**
 * The Detection panel on the Settings page: for each camera with live
 * video, whether Kestrel looks for people, vehicles, animals and parcels on it, which
 * of its streams it reads, and the masks and zones drawn over a picture from
 * that stream. A mask is left out of what's watched for motion, such as a
 * road or a tree, and a zone names where something was found, such as Drive.
 * Shapes are drawn a point at a time with taps on the picture, and kept as
 * fractions of it, so they stay put whichever stream is read.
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
import { phArrowCounterClockwise, phPlus, phTrash, phX } from "./icons.ts";
import { element } from "./shared.ts";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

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

const button = (text: string, icon?: string) => {
  const created = element("gw-button", text);

  if (icon !== undefined) created.setAttribute("icon", icon);
  created.setAttribute("appearance", "outlined");
  created.setAttribute("variant", "neutral");

  return created;
};

/** What's being drawn: a mask or a zone, and its points so far. */
interface Drawing {
  readonly kind: "mask" | "zone";
  readonly points: Array<DetectionPoint>;
}

/**
 * One camera's part of the panel. `turnOn` makes its detection the first
 * time it's switched on, and `changed` runs after every edit, so the page can
 * tell it has something to save.
 */
export const cameraDetection = (
  camera: Camera,
  name: string,
  draft: DetectionDraft | undefined,
  options: {
    readonly turnOn: () => DetectionDraft;
    readonly changed: () => void;
  },
) => {
  const section = element("section");
  const heading = element("div");
  const power = element("gw-switch");
  const body = element("div");

  section.className = "settings-group detection-camera";
  heading.className = "detection-heading";
  body.className = "detection-body";

  power.label = name;
  power.checked = draft?.enabled ?? false;
  power.hint = "Looks for these while something moves outside the masks";
  heading.append(power);
  section.append(heading, body);

  let entry = draft;

  /** What's being drawn, if anything; it's dropped when the panel's built again. */
  let drawing: Drawing | undefined;

  const fill = () => {
    if (entry === undefined || !entry.enabled || camera.live === null) {
      body.replaceChildren();

      return;
    }

    const current = entry;
    const live = camera.live;

    const stream = element("gw-segmented");

    stream.label = "Stream";
    stream.options = [
      { value: "sub", label: "Small" },
      { value: "main", label: "Main" },
    ];
    stream.value = current.stream;
    stream.addEventListener("change", () => {
      current.stream = stream.value === "main" ? "main" : "sub";
      options.changed();
      fill();
    });

    const labels = element("gw-row");

    labels.append(
      ...detectionLabels.map((label) => {
        const box = element("gw-checkbox");

        box.label = labelNames[label];
        box.checked = current.labels.includes(label);
        box.addEventListener("change", () => {
          current.labels = detectionLabels.filter((each) =>
            each === label ? box.checked : current.labels.includes(each),
          );
          options.changed();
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
      current.stream === "sub" && live.sub !== null ? live.sub : live.main,
    );
    image.draggable = false;

    // A small stream stretched to the main one's shape shows that way here too
    if (current.stream === "sub" && live.subRatio !== null) {
      picture.style.aspectRatio = String(live.subRatio);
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
      picture.classList.toggle("drawing", true);
      drawAreas();
      tools();
    });

    // Adding a shape, or the steps of the one being drawn
    const toolRow = element("gw-row");

    const tools = () => {
      picture.classList.toggle("drawing", drawing !== undefined);

      if (drawing === undefined) {
        const mask = button("Add mask", phPlus);
        const zone = button("Add zone", phPlus);

        mask.addEventListener("click", () => {
          drawing = { kind: "mask", points: [] };
          drawAreas();
          tools();
        });
        zone.addEventListener("click", () => {
          drawing = { kind: "zone", points: [] };
          drawAreas();
          tools();
        });
        toolRow.replaceChildren(mask, zone);

        return;
      }

      const drawn = drawing;
      const finish = button(drawn.kind === "mask" ? "Keep mask" : "Keep zone");
      const undo = button("Undo point", phArrowCounterClockwise);
      const cancel = button("Cancel", phX);

      const hint = element(
        "p",
        drawn.points.length < 3
          ? `Tap the picture at each corner, ${3 - drawn.points.length} more at least`
          : "Tap for another corner, or keep it",
      );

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

        drawing = undefined;
        options.changed();
        fill();
      });
      undo.addEventListener("click", () => {
        drawn.points.pop();
        drawAreas();
        tools();
      });
      cancel.addEventListener("click", () => {
        drawing = undefined;
        drawAreas();
        tools();
      });
      toolRow.replaceChildren(finish, undo, cancel, hint);
    };

    // Each mask and zone kept, to name a zone or remove one
    const list = element("div");

    list.className = "detection-list";

    const removeButton = (what: string, remove: () => void) => {
      const created = button(`Remove ${what}`, phTrash);

      created.setAttribute("appearance", "plain");
      created.setAttribute("labels", "hide");
      created.addEventListener("click", () => {
        remove();
        options.changed();
        fill();
      });

      return created;
    };

    list.append(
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

    drawAreas();
    tools();
    body.replaceChildren(stream, labels, picture, toolRow, list);
  };

  power.addEventListener("change", () => {
    if (power.checked && entry === undefined) entry = options.turnOn();

    if (entry !== undefined) entry.enabled = power.checked;

    drawing = undefined;
    options.changed();
    fill();
  });

  fill();

  return section;
};
