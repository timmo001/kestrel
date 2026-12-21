/**
 * The Sources section: a list of the sources, one picked and edited at a
 * time. Each has a Run box (off keeps its settings but the server doesn't
 * start it), its name, its id until it's saved, the settings its kind takes,
 * the cameras of a kind you list yourself, and a way to remove it. A source
 * whose cameras can send their clips to Kestrel has a switch for it, which
 * changes the camera at once rather than on a save. Secrets never come back
 * from the server: a saved one shows as saved, and stays as it is unless
 * you type a new one.
 *
 * @module
 */
import type {
  KindInfo,
  SettingField,
  UploadState,
} from "@timmo001/kestrel-core";
import { on, type MenuItem } from "@timmo001/groundwork-ui";
import { call } from "./api.ts";
import { phPlus, phTrash } from "./icons.ts";
import {
  anchorOf,
  button,
  fieldGrid,
  group,
  marked,
  none,
  settingRow,
  type Confirmation,
  type Describe,
} from "./settings-parts.ts";
import { picker } from "./settings-picker.ts";
import {
  freeName,
  sourceChanged,
  type Draft,
  type EditState,
  type Values,
} from "./settings-state.ts";
import { sourceName, type SourceScope } from "./settings-sections.ts";
import { element } from "./shared.ts";

export interface SourcesOptions {
  readonly state: EditState;
  readonly describe: Describe;
  readonly confirm: Confirmation;
  /** After every edit, so the page can tell it has something to save. */
  readonly changed: () => void;
}

export interface SourcesSection {
  /** Draws the sources again, such as after a save or a discard. */
  readonly render: () => void;
  /** Picks a source by its key, to show its settings. */
  readonly pick: (key: string) => void;
  /** The id of the source shown, which a saved source's key is. */
  readonly selected: () => string | undefined;
  /** The sources as the catalogue knows them. */
  readonly scopes: () => ReadonlyArray<SourceScope>;
}

/** A field for one setting, writing what's typed into `values`. */
const settingInput = (
  field: SettingField,
  values: Values,
  savedSecret: boolean,
  find: string,
) => {
  const input = element("gw-input");
  const value = values[field.key];

  input.label = field.label;
  input.name = field.key;
  input.hint = field.hint ?? "";
  input.optional = !field.required;
  input.value = value === undefined ? "" : String(value);

  if (find !== "") marked(input, find);

  if (field.type === "secret") {
    input.type = "password";
    input.reveal = true;
    input.autocomplete = "new-password";
    input.placeholder = savedSecret ? "Saved; type to change it" : "";
  }

  if (field.type === "number") {
    input.type = "number";
    input.inputmode = "numeric";
  }

  // An address gets a row of its own, as it's often longer than the column
  if (field.type === "address") {
    input.monospace = true;
    input.style.gridColumn = "1 / -1";
  }

  input.addEventListener("input", () => {
    const typed = field.type === "secret" ? input.value : input.value.trim();

    if (typed === "") Reflect.deleteProperty(values, field.key);
    else values[field.key] = field.type === "number" ? Number(typed) : typed;
  });

  return input;
};

/**
 * The Sources section in `container`, with its Add source menu and its
 * picker.
 */
export const sourcesSection = (
  container: HTMLElement,
  options: SourcesOptions,
): SourcesSection => {
  const { state, describe, confirm, changed } = options;

  const toolbar = element("gw-row");
  const addMenu = element("gw-menu-button");
  const list = picker("Sources", (key) => pick(key));

  let picked: string | undefined;
  let created = 0;

  addMenu.setAttribute("label", "Add source");
  addMenu.setAttribute("appearance", "outlined");
  addMenu.setAttribute("icon", phPlus);
  marked(addMenu, "add-source");
  toolbar.append(addMenu);
  container.replaceChildren(toolbar, list.frame);

  const pickedDraft = () =>
    state.drafts.find((source) => source.key === picked) ?? state.drafts[0];

  /** A camera's fields for a kind you list cameras for yourself. */
  const cameraCard = (
    source: Draft,
    fields: ReadonlyArray<SettingField>,
    camera: Values,
    at: number,
  ) => {
    const card = element("gw-card");
    const remove = button("Remove camera", phTrash);

    card.setAttribute("heading", `Camera ${at + 1}`);
    card.setAttribute("level", "4");
    remove.slot = "actions";
    remove.setAttribute("labels", "hide");
    remove.setAttribute("appearance", "plain");
    remove.addEventListener("click", () => {
      source.cameras.splice(at, 1);
      draw();
      changed();
    });
    card.append(
      remove,
      fieldGrid(fields.map((field) => settingInput(field, camera, false, ""))),
    );

    return card;
  };

  const cameraList = (source: Draft, fields: ReadonlyArray<SettingField>) => {
    const add = button("Add camera", phPlus);
    const about = describe(`source:${source.key}:cameras`);

    add.addEventListener("click", () => {
      source.cameras.push({
        id: freeName(
          String(source.cameras.length + 1),
          source.cameras.map((camera) => camera["id"]),
        ),
      });
      draw();
      changed();
    });

    const actions = element("gw-row");

    actions.append(add);

    return marked(
      group(
        about.label,
        about.help,
        ...source.cameras.map((camera, at) =>
          cameraCard(source, fields, camera, at),
        ),
        actions,
      ),
      `source:${source.key}:cameras`,
    );
  };

  /** A switch that points a source's cameras at Kestrel's own receiver, for a saved source whose cameras can send their clips. */
  const uploads = (source: Draft) => {
    if (!source.saved || !state.uploadable.has(source.id)) return [];

    const id = `source:${source.key}:uploads`;
    const send = element("gw-switch");
    const result = element("gw-alert");
    const params = { source: source.id };

    const describeState = (current: UploadState) => {
      send.checked = current.on;
      send.hint = current.on
        ? current.last === null
          ? "On. No clips have come yet."
          : `On. The last clip came ${new Date(current.last).toLocaleString()}.`
        : "";
    };

    send.label = describe(id).label;
    send.labelHidden = true;
    send.disabled = true;
    send.hint = "Asking the camera…";
    result.hidden = true;

    void call((api) => api.sources.uploads({ params }))
      .then((current) => {
        describeState(current);
        send.disabled = false;
      })
      .catch((error) => {
        send.hint = `Can't ask the camera: ${error instanceof Error ? error.message : String(error)}`;
      });

    send.addEventListener("change", () => {
      const turnedOn = send.checked;

      send.disabled = true;
      send.hint = turnedOn
        ? "Setting up the camera and testing it…"
        : "Stopping it…";
      result.hidden = true;

      void call((api) =>
        api.sources.sendUploads({ params, payload: { on: turnedOn } }),
      )
        .then((check) => {
          result.textContent = check.message;
          result.setAttribute(
            "tone",
            check.tested === false ? "warning" : "success",
          );
          result.hidden = false;

          return call((api) => api.sources.uploads({ params }));
        })
        .then(describeState)
        .catch((error) => {
          send.checked = !turnedOn;
          result.textContent =
            error instanceof Error ? error.message : String(error);
          result.setAttribute("tone", "danger");
          result.hidden = false;
        })
        .finally(() => {
          send.disabled = false;
        });
    });

    return [settingRow(describe(id), id, send), result];
  };

  /** The picked source's editor. */
  const editor = (source: Draft) => {
    const kind = state.kinds.find((each) => each.kind === source.kind);
    const own = (part: string) => `source:${source.key}:${part}`;

    const title = element("div");
    const heading = element("h3", sourceName(source));
    const remove = button("Remove source", phTrash, "danger");

    title.className = "settings-editor-title";
    remove.setAttribute("appearance", "plain");
    remove.addEventListener("click", (event) =>
      confirm.ask(
        {
          heading: `Remove ${sourceName(source)}?`,
          text: "It leaves Kestrel's settings when you save.",
          label: "Remove",
          run: () => {
            state.drafts.splice(state.drafts.indexOf(source), 1);
            picked = undefined;
            draw();
            changed();
          },
        },
        anchorOf(event),
      ),
    );
    title.append(heading, remove);

    // Off keeps the source and its settings, but the server doesn't start it
    const power = element("gw-checkbox");

    power.label = describe(own("run")).label;
    power.hint = describe(own("run")).help;
    power.checked = source.enabled;
    marked(power, own("run"));
    power.addEventListener("change", () => {
      source.enabled = power.checked;
    });

    const name = element("gw-input");

    name.label = describe(own("name")).label;
    name.hint = describe(own("name")).help;
    name.value = source.name;
    marked(name, own("name"));
    name.addEventListener("input", () => {
      source.name = name.value;
      heading.textContent = sourceName(source);
      refresh();
    });

    const fields: Array<HTMLElement> = [name];

    if (!source.saved) {
      const id = element("gw-input");

      id.label = describe(own("id")).label;
      id.hint = describe(own("id")).help;
      id.monospace = true;
      id.value = source.id;
      marked(id, own("id"));
      id.addEventListener("input", () => {
        source.id = id.value.trim();
        refresh();
      });
      fields.push(id);
    }

    for (const field of kind?.fields ?? []) {
      fields.push(
        settingInput(
          field,
          source.settings,
          source.secrets.includes(field.key),
          own(`field:${field.key}`),
        ),
      );
    }

    const parts: Array<HTMLElement> = [title, power, fieldGrid(fields)];

    if (kind === undefined) {
      const alert = element(
        "gw-alert",
        `The server has no kind of source called ${source.kind}.`,
      );

      alert.setAttribute("tone", "warning");
      parts.push(alert);
    }

    if (kind?.cameraFields) parts.push(cameraList(source, kind.cameraFields));

    parts.push(...uploads(source));

    return parts;
  };

  /** The list's rows, with each source's kind under its name. */
  const refresh = () => {
    list.update(
      state.drafts.map((source) => ({
        value: source.key,
        label: sourceName(source),
        hint: [
          state.kinds.find((each) => each.kind === source.kind)?.name ??
            source.kind,
          source.id,
        ].join(" · "),
        changed: sourceChanged(state, source),
        find: `source:${source.key}`,
      })),
      pickedDraft()?.key,
    );
  };

  const draw = () => {
    const source = pickedDraft();

    picked = source?.key;
    refresh();
    list.frame.toggleAttribute("data-empty", source === undefined);
    list.editor.replaceChildren(
      ...(source === undefined
        ? [none("No sources yet. Add one to see its cameras.")]
        : editor(source)),
    );
  };

  const pick = (key: string) => {
    if (key === picked) return;

    picked = key;
    draw();
  };

  const addSource = (kind: KindInfo) => {
    created += 1;

    const key = `new-${created}`;

    state.drafts.push({
      key,
      id: freeName(
        kind.kind,
        state.drafts.map((source) => source.id),
      ),
      kind: kind.kind,
      name: kind.name,
      enabled: true,
      settings: {},
      cameras: kind.cameraFields === null ? [] : [{ id: "1" }],
      secrets: [],
      saved: false,
    });
    // A new source opens, ready to fill in
    picked = key;
    draw();
    changed();
  };

  on(addMenu, "select", (event) => {
    const kind = state.kinds.find((each) => each.kind === event.detail.value);

    if (kind !== undefined) addSource(kind);
  });

  // The kinds are known once the settings load, so the menu is filled then
  const draws = () => {
    addMenu.items = state.kinds.map((kind): MenuItem => ({
      value: kind.kind,
      label: kind.name,
      description: kind.description,
    }));
    draw();
  };

  return {
    render: draws,
    pick,
    selected: () => pickedDraft()?.id,
    scopes: () =>
      state.drafts.map((source) => {
        const kind = state.kinds.find((each) => each.kind === source.kind);

        return {
          key: source.key,
          id: source.id,
          name: source.name,
          kindName: kind?.name ?? source.kind,
          fields: (kind?.fields ?? []).map((field) => ({
            key: field.key,
            label: field.label,
            hint: field.hint,
          })),
          cameraList: Boolean(kind?.cameraFields),
          saved: source.saved,
          uploads: state.uploadable.has(source.id),
        };
      }),
  };
};
