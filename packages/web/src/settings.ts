/**
 * The Settings page: Groundwork's split of a list of sections beside the
 * section picked, with a search of every setting above the list. Sources,
 * Cameras, Recording and Detection wait for a Save in the section's own
 * header, each sending the settings as last saved with its edits in place;
 * Notifications, Devices, Backups and About apply as you go. On a narrow
 * screen the list and the section are pages of their own, with Back.
 *
 * The address names the section (`/settings?section=backups`). Picking from
 * the list adds a history entry on a narrow screen, so Back returns to it,
 * and switching otherwise replaces the entry. Leaving a section that has
 * edits asks first, whether by the list, a search hit, Back, Esc or the
 * browser's Back, and the page's `DirtyState` follows the sections so that
 * leaving Settings, or the tab, asks too.
 *
 * @module
 */
import type { AnyAlertKind } from "@timmo001/kestrel-server/api";
import {
  createIcon,
  DirtyState,
  getStorage,
  withViewTransition,
} from "@timmo001/groundwork-ui";
import { Match, Option, Schema } from "effect";
import { aboutPanel, type AboutPanel } from "./about.ts";
import { whatsNewDot } from "./whats-new.ts";
import type { AndroidApp } from "./android-app.ts";
import { backupsPanel } from "./backups.ts";
import { call } from "./api.ts";
import { ownLabel } from "./cameras.ts";
import { detectionSection } from "./detection-settings.ts";
import { devicesPanel } from "./devices.ts";
import { phCaretLeft, phFloppyDisk } from "./icons.ts";
import type { InstallOffer } from "./install.ts";
import { notificationsPanel } from "./notifications.ts";
import { href, navigate } from "./router.ts";
import { camerasSection, shownName } from "./settings-cameras.ts";
import { confirmation, none } from "./settings-parts.ts";
import { recordingSection } from "./settings-recording.ts";
import {
  find as findSettings,
  sectionIds,
  sections,
  settingsOf,
  type SectionId,
  type Setting,
  type SettingsScope,
} from "./settings-sections.ts";
import { sourcesSection } from "./settings-sources.ts";
import {
  adopt,
  bufferedSections,
  emptyState,
  merged,
  payload,
  problems,
  sameIn,
  type BufferedSection,
} from "./settings-state.ts";
import { element, find } from "./shared.ts";

export interface SettingsOptions {
  /** After a save, so the other pages pick up new cameras and names. */
  readonly onSaved: () => Promise<void>;
  /** The install offer, which About shows while the browser can install. */
  readonly install: InstallOffer;
  /** The service worker, which this device's push goes through. */
  readonly worker: Promise<ServiceWorkerRegistration | undefined>;
  /** The Android app, when the page runs in it. */
  readonly androidApp: Promise<AndroidApp | undefined>;
}

export interface SettingsPage {
  /** Loads the kinds of source, the saved settings and the cameras, and starts each section. */
  readonly start: () => Promise<void>;
  /** Follows the address: shows the section it names, asking first when the one shown has edits. */
  readonly open: (section: SectionId | undefined) => void;
  /** Whether this device's rules play a kind's sound. */
  readonly plays: (kind: AnyAlertKind) => boolean;
}

const storage = getStorage();

const widthKey = "kestrel:settings:list-width";

/** Below this the list and the section are pages of their own. */
const narrowQuery = "(width < 60rem)";

/** The list's width in rem: what it starts at, and what its handle moves between. */
const listRem = { min: 20, fallback: 32, max: 48 } as const;

/** How long a setting a search jumped to stays marked. */
const markedMs = 1600;

const decodeWidth = Schema.decodeUnknownOption(
  Schema.Finite.check(Schema.isGreaterThan(0)),
);

const moves: ReadonlyArray<string> = ["ArrowUp", "ArrowDown", "Home", "End"];

/** Where a mark puts the focus: the control, or the first one inside what's marked. */
const controls =
  "gw-input, gw-checkbox, gw-switch, gw-segmented, gw-select, gw-sortable, gw-button, gw-menu-button, input, select, textarea, button";

/** Which way a change of section slides: on to a later one or the list's, back to an earlier one or from it. */
const slide = (from: SectionId | undefined, to: SectionId | undefined) => {
  const at = (id: SectionId | undefined) =>
    id === undefined ? -1 : sectionIds.indexOf(id);

  return at(to) >= at(from) ? "gw-forward" : "gw-back";
};

const isBuffered = (id: SectionId | undefined): id is BufferedSection =>
  bufferedSections.some((each) => each === id);

/** What a section's row, or a search hit, shows next to its icon. */
const rowParts = (icon: string, title: string, hint: string) => {
  const end = element("span");
  const name = element("span", title);
  const line = element("span", hint);

  name.className = "title";
  line.className = "hint";
  end.className = "end";

  return { parts: [createIcon(icon), name, line, end] as const, end };
};

export const settingsPage = (options: SettingsOptions): SettingsPage => {
  const root = find("section", "settings-page");

  if (root === null) {
    return {
      start: async () => undefined,
      open: () => undefined,
      plays: () => false,
    };
  }

  const state = emptyState();
  const screen = window.matchMedia(narrowQuery);

  const rem =
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
    16;

  /** The section in the address, if it names one. */
  let section: SectionId | undefined;
  let narrow = screen.matches;
  let loaded = false;
  let pushedByList = false;
  let unsaved: ReadonlyArray<BufferedSection> = [];
  let noteFor: SectionId | undefined;
  let query = "";
  let cursor: string | undefined;
  let counts: Partial<Record<SectionId, number | undefined>> = {};

  // What the list restores when it comes back over a section
  let returnTo: string | undefined;
  let listScroll = 0;
  let focusBack = false;
  let marking: ReturnType<typeof setTimeout> | undefined;

  /** The sections' parts, which are made below and which a section's text needs for what it says. */
  let notifications: ReturnType<typeof notificationsPanel> | undefined;
  let about: AboutPanel | undefined;
  let sourcesPart: ReturnType<typeof sourcesSection> | undefined;
  let detectionPart: ReturnType<typeof detectionSection> | undefined;

  // The frame

  const split = element("div");
  const listPane = element("div");
  const search = element("gw-input");
  const rows = element("nav");
  const results = element("div");
  const handle = element("gw-resize-handle");
  const detailPane = element("div");
  const head = element("div");
  const back = element("gw-button", "Back to the sections");
  const title = element("h2");
  const save = element("gw-button", "Save");
  const note = element("gw-alert");
  const body = element("div");
  const skeleton = element("gw-skeleton-lines");
  const failed = element("gw-alert");

  split.className = "settings-split";
  listPane.className = "settings-list-pane";
  detailPane.className = "settings-detail-pane";
  head.className = "settings-head";
  body.className = "settings-body";
  rows.className = "settings-rows";
  results.className = "settings-rows";

  search.className = "settings-search";
  search.setAttribute("type", "search");
  search.setAttribute("size", "small");
  search.label = "Search settings";
  search.labelHidden = true;
  search.placeholder = "Search settings";

  rows.setAttribute("aria-label", "Settings sections");
  results.setAttribute("role", "group");
  results.setAttribute("aria-label", "Settings found");
  results.hidden = true;

  handle.setAttribute("label", "Resize the list");
  handle.setAttribute("grow", "end");
  handle.setAttribute("min", String(listRem.min * rem));
  handle.setAttribute("max", String(listRem.max * rem));
  handle.setAttribute("default-value", String(listRem.fallback * rem));

  back.className = "settings-back";
  back.setAttribute("size", "small");
  back.setAttribute("appearance", "plain");
  back.setAttribute("variant", "neutral");
  back.setAttribute("labels", "hide");
  back.setAttribute("label", "Back to the sections");
  back.setAttribute("icon", phCaretLeft);

  save.setAttribute("icon", phFloppyDisk);
  save.setAttribute("appearance", "filled");
  save.setAttribute("variant", "brand");
  save.hidden = true;

  note.hidden = true;
  note.className = "settings-note";

  skeleton.setAttribute("lines", "6");
  skeleton.setAttribute("aria-busy", "true");
  failed.setAttribute("tone", "danger");
  failed.hidden = true;

  const holder = (id: SectionId) => {
    const held = element("section");

    held.className = "settings-section";
    held.dataset["section"] = id;
    held.hidden = true;

    return held;
  };

  const holders: Record<SectionId, HTMLElement> = {
    sources: holder("sources"),
    cameras: holder("cameras"),
    recording: holder("recording"),
    detection: holder("detection"),
    notifications: holder("notifications"),
    devices: holder("devices"),
    backups: holder("backups"),
    about: holder("about"),
  };

  head.append(back, title, save, note);
  body.append(skeleton, failed, ...sectionIds.map((id) => holders[id]));
  detailPane.append(head, body);
  listPane.append(search, rows, results);
  split.append(listPane, handle, detailPane);
  root.replaceChildren(split);

  const confirm = confirmation(root);

  // What there is to find

  const scope = (): SettingsScope => ({
    address: about?.address(),
    installable: options.install.available(),
    sources: sourcesPart?.scopes() ?? [],
    cameras: state.cameras.map((camera) => ({
      id: camera.id,
      name: shownName(state, camera.id, ownLabel(camera)),
      source:
        state.drafts.find((source) => source.id === camera.source)?.name ??
        camera.source,
      live: camera.live !== null,
      detecting:
        state.detection.find((each) => each.camera === camera.id)?.enabled ??
        false,
    })),
    notifications: notifications?.scope() ?? {
      alerts: false,
      sounds: false,
      test: false,
      cameras: [],
    },
  });

  let catalogue: ReadonlyMap<string, Setting> | undefined;

  const index = () =>
    (catalogue ??= new Map(settingsOf(scope()).map((each) => [each.id, each])));

  /** What a control is called and says, as the search knows it. A control drawn before the catalogue has it asks the catalogue again once. */
  const describe = (id: string) => {
    const known = index().get(id);

    if (known !== undefined) return known;

    catalogue = undefined;

    return index().get(id) ?? { label: id, help: "" };
  };

  // The list

  const shownSection = (): SectionId | undefined =>
    narrow ? section : (section ?? sectionIds[0]);

  const rowItems = (list: HTMLElement) =>
    [...list.querySelectorAll(".settings-item")].filter(
      (each) => each instanceof HTMLElement,
    );

  /** One row in the tab order, the rest reached with the arrow keys. */
  const tabbing = (list: HTMLElement) => {
    const items = rowItems(list);

    const tabbable =
      items.find((each) => each.dataset["key"] === cursor) ??
      items.find((each) => each.getAttribute("aria-current") === "true") ??
      items[0];

    for (const each of items) each.tabIndex = each === tabbable ? 0 : -1;
  };

  const navRows = new Map<
    SectionId,
    { readonly row: HTMLButtonElement; readonly end: HTMLElement }
  >();

  const dot = () => {
    const unsavedDot = element("gw-dot");

    unsavedDot.setAttribute("tone", "accent");
    unsavedDot.setAttribute("label", "Unsaved changes");

    return unsavedDot;
  };

  const aboutDot = whatsNewDot();

  /** Each row's mark of unsaved changes, its count, and which one is open. */
  const refreshRows = () => {
    const shown = shownSection();

    const saved = loaded ? state.saved : undefined;

    counts = {
      ...counts,
      sources: loaded ? state.drafts.length : undefined,
      cameras: loaded ? state.cameras.length : undefined,
      recording: saved?.recording.cameras.length,
      detection: saved?.detection.filter((each) => each.enabled).length,
    };

    for (const [id, { row, end }] of navRows) {
      const count = counts[id];

      row.setAttribute("aria-current", String(!narrow && id === shown));

      end.replaceChildren(
        ...(id === "about" ? [aboutDot] : []),
        ...(isBuffered(id) && unsaved.includes(id) ? [dot()] : []),
        ...(count === undefined ? [] : [element("span", String(count))]),
      );
    }

    tabbing(rows);
  };

  for (const id of sectionIds) {
    const info = sections[id];
    const row = element("button");
    const { parts, end } = rowParts(info.icon, info.title, info.hint);

    row.type = "button";
    row.className = "settings-item";
    row.dataset["key"] = id;
    row.dataset["row"] = id;
    row.append(...parts);
    row.addEventListener("click", () => {
      cursor = id;
      select(id, row);
    });
    navRows.set(id, { row, end });
    rows.append(row);
  }

  const hitRow = (hit: Setting) => {
    const info = sections[hit.section];
    const row = element("button");

    const subtitle =
      hit.subName !== undefined && hit.subName !== hit.label
        ? `${hit.subName} · ${hit.help}`
        : hit.help;

    const { parts, end } = rowParts(info.icon, hit.label, subtitle);
    const chip = element("gw-chip", info.title);

    chip.setAttribute("size", "xs");
    end.append(chip);
    row.type = "button";
    row.className = "settings-item";
    row.dataset["key"] = hit.id;
    row.dataset["result"] = hit.id;
    row.append(...parts);
    row.addEventListener("click", () => {
      cursor = hit.id;
      jump(hit, row);
    });

    return row;
  };

  /** The rows of the settings a search finds, or the sections when it's empty. */
  const showResults = () => {
    const wanted = query.trim();

    rows.hidden = wanted !== "";
    results.hidden = wanted === "";

    if (wanted === "") return;

    const hits = findSettings(wanted, [...index().values()]);

    const focused = results.contains(document.activeElement)
      ? document.activeElement
      : null;

    const keep =
      focused instanceof HTMLElement ? focused.dataset["key"] : undefined;

    results.replaceChildren(
      ...hits.map(hitRow),
      ...(hits.length === 0 ? [none(`No setting matches “${wanted}”.`)] : []),
    );
    tabbing(results);

    if (keep !== undefined) {
      rowItems(results)
        .find((each) => each.dataset["key"] === keep)
        ?.focus({ preventScroll: true });
    }
  };

  /** The catalogue may have changed with what's shown, so a search is read again. */
  const invalidate = () => {
    catalogue = undefined;

    if (query.trim() !== "") showResults();
  };

  const onFocus = (event: Event) => {
    const row =
      event.target instanceof Element
        ? event.target.closest(".settings-item")
        : null;

    if (row instanceof HTMLElement) {
      cursor = row.dataset["key"];
      tabbing(row.parentElement ?? rows);
    }
  };

  /** The arrow keys move between the rows, Home and End to the ends. */
  const onListKey = (event: KeyboardEvent) => {
    if (!moves.includes(event.key)) return;

    const list = event.currentTarget;

    if (!(list instanceof HTMLElement)) return;

    const items = rowItems(list);
    const at = items.findIndex((each) => each === document.activeElement);
    const last = items.length - 1;

    const step = event.key === "ArrowDown" ? 1 : -1;

    const next = Match.value(event.key).pipe(
      Match.when("Home", () => 0),
      Match.when("End", () => last),
      Match.orElse(() => Math.min(last, Math.max(0, at + step))),
    );

    event.preventDefault();
    items[next]?.focus();
  };

  for (const list of [rows, results]) {
    list.addEventListener("keydown", onListKey);
    list.addEventListener("focusin", onFocus);
  }

  /** Down from the search goes to the rows; Esc clears it first. */
  search.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      const list = results.hidden ? rows : results;

      event.preventDefault();
      (
        rowItems(list).find((each) => each.tabIndex === 0) ?? rowItems(list)[0]
      )?.focus();
    } else if (event.key === "Escape" && query !== "") {
      event.preventDefault();
      event.stopPropagation();
      search.value = "";
      query = "";
      showResults();
    }
  });

  search.addEventListener("input", () => {
    query = search.value;
    showResults();
  });

  // The list's width: kept on this device, and never animated

  const storedWidth = () =>
    Option.getOrUndefined(decodeWidth(storage.get(widthKey)));

  const showWidth = (width: number | undefined) => {
    split.style.setProperty(
      "--list-width",
      width === undefined ? "" : `${width}px`,
    );
    handle.value = width ?? listRem.fallback * rem;
  };

  showWidth(storedWidth());
  handle.addEventListener("input", () => showWidth(handle.value));
  handle.addEventListener("change", () => {
    showWidth(handle.value);
    storage.set(widthKey, handle.value);
  });
  handle.addEventListener("cancel", () => showWidth(storedWidth()));

  // Unsaved changes

  const unsavedIn = (id: SectionId | undefined) =>
    isBuffered(id) && unsaved.includes(id);

  const say = (message: string, tone: "danger" | "success" = "success") => {
    note.textContent = message;
    note.setAttribute("tone", tone);
    note.hidden = message === "";
  };

  /** Draws the buffered sections once the settings are known, and again after a save or a discard. */
  const rendered = new Set<BufferedSection>();

  const renderers: Record<BufferedSection, () => void> = {
    sources: () => sourcesPart?.render(),
    cameras: () => camerasPart.render(),
    recording: () => recordingPart.render(),
    detection: () => detectionPart?.render(),
  };

  const ensure = (id: SectionId | undefined) => {
    if (!loaded || !isBuffered(id) || rendered.has(id)) return;

    rendered.add(id);
    renderers[id]();
  };

  const renderAgain = () => {
    rendered.clear();
    ensure(shownSection());
  };

  /** The sections with edits, from the fields as they are now against what the server last sent. */
  const check = () => {
    const saved = state.saved;
    const now = payload(state);

    unsaved =
      saved === undefined
        ? []
        : bufferedSections.filter((id) => !sameIn(id, now, saved));
    dirty.update(unsaved.join(","));
    save.disabled = !unsavedIn(shownSection());
    invalidate();
    refreshRows();
  };

  /** Puts every section back to what the server last sent. */
  const discard = () => {
    if (state.saved !== undefined) adopt(state, state.saved);

    unsaved = [];
    renderAgain();
    say("");
    save.disabled = true;
    invalidate();
    refreshRows();
  };

  // Save stays off until something changes, and leaving Settings or the tab with changes asks first
  const dirty = new DirtyState<string>({ discard });

  dirty.start("");

  const camerasPart = camerasSection(holders.cameras, { state, describe });

  const recordingPart = recordingSection(holders.recording, {
    state,
    describe,
  });

  sourcesPart = sourcesSection(holders.sources, {
    state,
    describe,
    confirm,
    changed: check,
  });
  detectionPart = detectionSection(holders.detection, {
    state,
    describe,
    changed: check,
  });

  // Each buffered section's own fields tell the page it has edits, once their own listeners have written them
  for (const id of bufferedSections) {
    for (const type of ["input", "change"]) {
      holders[id].addEventListener(type, check);
    }
  }

  notifications = notificationsPanel(holders.notifications, {
    worker: options.worker,
    androidApp: options.androidApp,
    describe,
    onChange: invalidate,
  });

  const devices = devicesPanel(holders.devices, {
    describe,
    confirm,
    onCount: (count) => {
      counts = { ...counts, devices: count };
      refreshRows();
    },
  });

  const backups = backupsPanel(holders.backups, {
    describe,
    confirm,
    onCount: (count) => {
      counts = { ...counts, backups: count };
      refreshRows();
    },
  });

  about = aboutPanel(holders.about, {
    describe,
    install: options.install,
    androidApp: options.androidApp,
    onChange: invalidate,
  });

  // Showing a section

  /** The setting a search jumped to is marked for a moment, and has the focus. */
  const mark = (target: HTMLElement) => {
    focusBack = false;
    clearTimeout(marking);
    root.querySelector("[data-found]")?.removeAttribute("data-found");
    target.setAttribute("data-found", "");
    target.scrollIntoView({ block: "center" });

    const control = target.matches(controls)
      ? target
      : (target.querySelector(controls) ?? target);

    if (!(control instanceof HTMLElement)) return;

    if (control === target && !target.matches(controls)) {
      target.tabIndex = -1;
    }

    control.focus({ preventScroll: true });
    marking = setTimeout(() => {
      target.removeAttribute("data-found");
    }, markedMs);
  };

  /** Shows the setting a search found, in its section's source or camera first. */
  const reveal = (setting: Setting) => {
    if (setting.sub !== undefined) {
      if (setting.section === "sources") sourcesPart?.pick(setting.sub);

      if (setting.section === "detection") detectionPart?.pick(setting.sub);
    }

    const held = holders[setting.section];

    const shown = (found: Element | null) =>
      found instanceof HTMLElement && found.getClientRects().length > 0
        ? found
        : undefined;

    const target =
      shown(held.querySelector(`[data-find="${CSS.escape(setting.id)}"]`)) ??
      shown(held.querySelector(".settings-menu"));

    if (target !== undefined) mark(target);
  };

  const paint = () => {
    const shown = shownSection();
    const info = shown === undefined ? undefined : sections[shown];

    ensure(shown);

    // A note is about the section it was said in
    if (noteFor !== shown) {
      say("");
      noteFor = shown;
    }

    split.dataset["view"] = narrow
      ? section === undefined
        ? "list"
        : "detail"
      : "split";
    root.dataset["section"] = shown ?? "";

    for (const id of sectionIds) holders[id].hidden = id !== shown;

    title.textContent = info?.title ?? "";
    save.hidden = !isBuffered(shown);
    save.disabled = !unsavedIn(shown);
    skeleton.hidden = loaded || !isBuffered(shown) || !failed.hidden;
    refreshRows();
  };

  /** The list comes back over a section, or the section over the list, as the screen is narrow. */
  const settle = () => {
    if (narrow && section === undefined && returnTo !== undefined) {
      const list = results.hidden ? rows : results;

      list.scrollTop = listScroll;
      cursor = returnTo;
      tabbing(list);
      rowItems(list)
        .find((each) => each.dataset["key"] === returnTo)
        ?.focus({ preventScroll: true });
      returnTo = undefined;
    }

    if (focusBack && narrow && section !== undefined) {
      focusBack = false;
      back.focus({ preventScroll: true });
    }
  };

  /** What changing section shows: the section slides in, on a narrow screen as a page of its own. */
  const show = (
    from: SectionId | undefined,
    type: "gw-forward" | "gw-back",
    after?: () => void,
  ) => {
    const next = shownSection();

    if (narrow) {
      if (next === undefined) {
        returnTo = cursor ?? from;
      } else {
        listScroll = (results.hidden ? rows : results).scrollTop;
      }

      focusBack = next !== undefined;
    }

    const apply = () => {
      paint();
      after?.();
      settle();
    };

    if (root.hidden || from === next) {
      apply();

      return;
    }

    root.toggleAttribute("data-moving", true);
    void withViewTransition(apply, { types: [type] }).finally(() => {
      root.toggleAttribute("data-moving", false);
    });
  };

  /** A section is picked: it is in the address, with an entry of its own to go back through on a narrow screen. */
  const pick = (id: SectionId, after?: () => void) => {
    if (id === section) {
      after?.();

      return;
    }

    const from = shownSection();
    const pushes = narrow && section === undefined;
    const type = slide(from, id);

    section = id;
    pushedByList = pushes || pushedByList;
    navigate(href("settings", { search: { section: id } }), {
      replace: !pushes,
    });
    show(from, type, after);
  };

  /** Back to the list: a step back through history when the list pushed the section, else the list takes the entry's place. */
  const goBack = () => {
    if (section === undefined) return;

    if (pushedByList) {
      pushedByList = false;
      history.back();

      return;
    }

    const from = shownSection();

    section = undefined;
    navigate(href("settings"), { replace: true });
    show(from, "gw-back");
  };

  /** Goes to a section, or back to the list: asks first when the one being left has edits that aren't saved. */
  const select = (
    id: SectionId | undefined,
    anchor?: Element,
    after?: () => void,
  ) => {
    const left = shownSection();
    const target = narrow ? id : (id ?? sectionIds[0]);

    if (left !== undefined && target !== left && unsavedIn(left)) {
      confirm.ask(
        {
          heading: `Leave ${sections[left].title}?`,
          text: "Its changes aren't saved. Leaving discards them.",
          label: "Discard",
          run: () => {
            discard();

            if (id === undefined) goBack();
            else pick(id, after);
          },
        },
        anchor,
      );

      return;
    }

    if (id === undefined) goBack();
    else pick(id, after);
  };

  /** A setting is picked from the search: its section opens with it marked. */
  const jump = (setting: Setting, anchor?: Element) => {
    select(setting.section, anchor, () => reveal(setting));
  };

  const open = (asked: SectionId | undefined) => {
    if (asked === section) return;

    const left = shownSection();
    const target = narrow ? asked : (asked ?? sectionIds[0]);

    // Back and Forward: the entry is already there, so a step that would
    // leave edits behind is put back and asked about
    if (left !== undefined && target !== left && unsavedIn(left)) {
      history.pushState(
        null,
        "",
        href("settings", section === undefined ? {} : { search: { section } }),
      );
      confirm.ask({
        heading: `Leave ${sections[left].title}?`,
        text: "Its changes aren't saved. Leaving discards them.",
        label: "Discard",
        run: () => {
          discard();
          history.back();
        },
      });

      return;
    }

    pushedByList = false;
    section = asked;
    show(left, slide(left, target));
  };

  screen.addEventListener("change", () => {
    narrow = screen.matches;
    paint();
  });

  back.addEventListener("click", () => select(undefined, back));

  // Esc on a narrow screen leaves a section for the list, unless something inside has just used it
  root.addEventListener("keydown", (event) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      !narrow ||
      section === undefined ||
      confirm.asking ||
      event
        .composedPath()
        .some(
          (each) =>
            each instanceof Element &&
            each.matches("gw-popover, gw-dialog, gw-select, gw-menu-button"),
        )
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    select(undefined);
  });

  // Saving

  const loadCameras = () =>
    call((api) => api.cameras.list()).catch(() => state.cameras);

  const loadUploadable = () =>
    call((api) => api.sources.list())
      .then(
        (all) =>
          new Set(
            all.filter((source) => source.uploads).map((source) => source.id),
          ),
      )
      .catch(() => state.uploadable);

  const saveSection = async (id: BufferedSection) => {
    const found = problems(state, id);

    if (found.length > 0) {
      say(found.join("; "), "danger");

      return;
    }

    const sending = merged(state, id);

    if (sending === undefined) return;

    save.loading = true;

    const shown = sourcesPart?.selected();

    try {
      const stored = await call((api) =>
        api.sources.save({ payload: sending }),
      );

      adopt(state, stored);
      say(
        id === "sources"
          ? "Saved. The sources you changed are starting again."
          : "Saved.",
      );
      await options.onSaved();
      [state.cameras, state.uploadable] = await Promise.all([
        loadCameras(),
        loadUploadable(),
      ]);
      unsaved = [];
      dirty.start("");
      renderAgain();

      // A source just saved keeps the focus of the page, under its id for a key
      if (shown !== undefined) sourcesPart?.pick(shown);

      invalidate();
      paint();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), "danger");
    } finally {
      save.loading = false;
    }
  };

  save.addEventListener("click", () => {
    const shown = shownSection();

    if (isBuffered(shown)) void saveSection(shown);
  });

  const loadSettings = async (): Promise<void> => {
    try {
      const [kinds, settings, known, sending] = await Promise.all([
        call((api) => api.sources.kinds()),
        call((api) => api.sources.settings()),
        loadCameras(),
        loadUploadable(),
      ]);

      state.kinds = kinds;
      state.cameras = known;
      state.uploadable = sending;
      adopt(state, settings);
      loaded = true;
      failed.hidden = true;
      dirty.start("");
      renderAgain();
      invalidate();
      paint();
    } catch (error) {
      failed.textContent = `The settings can't be loaded yet: ${error instanceof Error ? error.message : String(error)}`;
      failed.hidden = false;
      skeleton.hidden = true;
      setTimeout(() => void loadSettings(), 5000);
    }
  };

  paint();

  return {
    start: async () => {
      void notifications?.start();
      void devices.start();
      void backups.start();
      void about?.start();
      await loadSettings();
    },
    open,
    plays: (kind) => notifications?.plays(kind) ?? false,
  };
};
