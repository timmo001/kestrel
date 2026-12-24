/**
 * Search by description on the Events page: a box that asks the server for
 * the kept finds closest to some words, shown as a grid of their pictures,
 * nearest first. Each picture opens large, and each find plays on the
 * Recordings page. Hidden while search is off.
 */
import type { CameraId, FoundMatch } from "@timmo001/kestrel-core";
import {
  BadSearch,
  SearchDownloading,
  SearchNoMemory,
  SearchOff,
  SearchUnavailable,
} from "@timmo001/kestrel-server/api";
import { Data, Effect, Schema } from "effect";
import { call, serverUrl } from "./api.ts";
import { cameraLabel, offersRecordings } from "./cameras.ts";
import { phPlay } from "./icons.ts";
import { dateTimeFormat, element, eventTones, localTime } from "./shared.ts";

/** A best match under this is unlikely to be what was asked for. */
const closeScore = 0.085;

/** How long before a find its recording plays from, as an alert does. */
const leadIn = 5_000;

/** The server's own words for why a search gave nothing, fit to show. */
const isSearchError = Schema.is(
  Schema.Union([
    BadSearch,
    SearchOff,
    SearchDownloading,
    SearchNoMemory,
    SearchUnavailable,
  ]),
);

const isSearchOff = Schema.is(SearchOff);

const noAnswer =
  "The search got no answer. Check the connection, then search again.";

export interface EventSearchOptions {
  /** Puts the words searched for in the address, or takes them out. */
  readonly onSearch: (q: string | undefined) => void;
  /** Plays a camera on the Recordings page from a time, such as `2026-11-12T08:30:00`. */
  readonly onOpen: (camera: CameraId, at: string) => void;
}

export interface EventSearch {
  /** The box and its results, to put above the events. */
  readonly element: HTMLElement;
  /** Shows what the address asks for, and whether search is on. */
  readonly open: (q: string | undefined) => void;
  /** Draws again once the cameras' names are known, and retries a failure. */
  readonly refresh: () => void;
  /** Closes the large picture as the page is left. */
  readonly leave: () => void;
}

type Outcome = Data.TaggedEnum<{
  Searching: {};
  Found: { readonly finds: ReadonlyArray<FoundMatch> };
  Failed: {
    readonly words: string;
    readonly tone: "warning" | "danger";
    /** Search turned out to be off. */
    readonly off: boolean;
  };
}>;

const Outcome = Data.taggedEnum<Outcome>();

/** Asks for the closest finds, with a failure as words to show. */
const ask = (q: string) =>
  call((api) =>
    api.events.search({ query: { q } }).pipe(
      Effect.map((finds) => Outcome.Found({ finds })),
      Effect.catch((error) =>
        Effect.succeed(
          Outcome.Failed(
            isSearchError(error)
              ? {
                  words: error.message,
                  tone: "warning",
                  off: isSearchOff(error),
                }
              : { words: noAnswer, tone: "danger", off: false },
          ),
        ),
      ),
    ),
  );

const describe = (found: FoundMatch) =>
  `${found.kind} at ${cameraLabel(found.camera)}, ${dateTimeFormat.format(new Date(found.time))}`;

const picture = (id: string) => serverUrl(`api/events/pictures/${id}`).href;

export const eventSearch = (options: EventSearchOptions): EventSearch => {
  const root = element("search");
  const form = element("form");
  const input = element("gw-input");
  const submit = element("gw-button", "Search");
  const clear = element("gw-button", "Clear");
  const status = element("p");
  const results = element("div");
  const viewer = element("gw-image-viewer");
  const viewerPlay = element("gw-button", "Play");

  /** The words the results are for. */
  let asked: string | undefined;
  let outcome: Outcome | undefined;
  /** Counts searches, so a slow answer can't replace a later one. */
  let run = 0;
  /** The finds shown, in the order the viewer steps through them. */
  let shown: ReadonlyArray<FoundMatch> = [];

  root.className = "event-search";
  root.hidden = true;
  form.className = "event-search-form";
  form.hidden = true;
  form.noValidate = true;
  input.setAttribute("type", "search");
  input.setAttribute("name", "q");
  input.setAttribute("maxlength", "200");
  input.setAttribute("autocomplete", "off");
  input.label = "Describe what you're looking for";
  input.placeholder = "Such as a red car";
  submit.setAttribute("type", "submit");
  submit.setAttribute("variant", "brand");
  clear.setAttribute("variant", "neutral");
  clear.setAttribute("appearance", "outlined");
  clear.hidden = true;
  status.className = "event-search-status";
  status.setAttribute("role", "status");
  results.className = "event-search-results";
  viewer.setAttribute("heading", "Picture");
  viewerPlay.setAttribute("slot", "actions");
  viewerPlay.setAttribute("size", "small");
  viewerPlay.setAttribute("icon", phPlay);
  // The bar's other buttons are icons too, and a word would wrap it on a phone
  viewerPlay.setAttribute("labels", "hide");
  viewer.append(viewerPlay);
  form.append(input, submit, clear);
  root.append(form, status, results);
  document.body.append(viewer);

  const play = (found: FoundMatch) =>
    options.onOpen(
      found.camera,
      localTime(new Date(new Date(found.time).getTime() - leadIn)),
    );

  const card = (found: FoundMatch, index: number) => {
    const made = element("gw-card");
    const open = element("button");
    const image = element("img");
    const row = element("gw-row");
    const kind = element("gw-chip", found.kind);

    // Under the results' own heading
    made.setAttribute("level", "4");
    made.setAttribute("heading", cameraLabel(found.camera));
    made.setAttribute(
      "description",
      [dateTimeFormat.format(new Date(found.time)), found.zone]
        .filter((part) => part !== null)
        .join(" · "),
    );
    open.type = "button";
    open.className = "event-search-picture";
    open.setAttribute("aria-label", `Open the picture: ${describe(found)}`);
    open.addEventListener("click", () => {
      viewer.show(
        shown.map((each) => ({ src: picture(each.id), name: describe(each) })),
        index,
      );
      offerViewerPlay();
    });
    image.src = picture(found.id);
    image.alt = "";
    image.loading = "lazy";
    open.append(image);
    kind.setAttribute("tone", eventTones[found.kind]);
    row.append(kind);

    if (offersRecordings(found.camera)) {
      const playButton = element("gw-button", "Play");

      playButton.setAttribute("size", "small");
      playButton.setAttribute("appearance", "plain");
      playButton.setAttribute("icon", phPlay);
      playButton.setAttribute("label", `Play ${describe(found)}`);
      playButton.addEventListener("click", () => play(found));
      row.append(playButton);
    }

    made.append(open, row);

    return made;
  };

  /** Offers Play on the large picture only where the one showing can play. */
  const offerViewerPlay = () => {
    const found = shown[viewer.index];
    const hidden = found === undefined || !offersRecordings(found.camera);

    // Hand the focus to the picture, as the viewer does with its own buttons
    if (hidden && viewerPlay.matches(":focus-within")) {
      const surface = viewer.shadowRoot?.querySelector('[part="surface"]');

      if (surface instanceof HTMLElement) {
        surface.focus({ preventScroll: true });
      }
    }

    viewerPlay.hidden = hidden;
  };

  const searching = () => {
    const spinner = element("gw-spinner");

    spinner.setAttribute("label", "Searching");
    status.append(
      spinner,
      "Searching. The first search can take a few seconds.",
    );
  };

  const failed = (words: string, tone: string) => {
    const alert = element("gw-alert", words);

    alert.setAttribute("tone", tone);
    results.append(alert);
  };

  const matches = () => {
    const best = shown[0];

    if (best === undefined) {
      const empty = element("gw-empty-state");

      empty.setAttribute("heading", "Nothing kept to search yet");
      empty.append(
        element(
          "p",
          "A picture is kept as each person, vehicle, animal or parcel is found from now on.",
        ),
      );
      results.append(empty);

      return;
    }

    const heading = element("h3", `Closest matches for “${asked ?? ""}”`);

    const note = element(
      "p",
      "Nearest first. These are guesses, so some may not be what you meant.",
    );

    const grid = element("gw-grid");

    // Read out only: the heading says the same on screen
    status.toggleAttribute("data-heard", true);
    status.textContent = `${shown.length} closest ${shown.length === 1 ? "match" : "matches"} for “${asked ?? ""}”`;
    results.append(heading);

    if (best.score < closeScore) {
      const weak = element(
        "gw-alert",
        "Nothing looks like a close match. These are the nearest.",
      );

      weak.setAttribute("tone", "warning");
      results.append(weak);
    } else {
      results.append(note);
    }

    grid.style.setProperty("--gw-grid-min", "15rem");
    grid.append(...shown.map(card));
    results.append(grid);
  };

  const draw = () => {
    const current = outcome;

    shown =
      current !== undefined && Outcome.$is("Found")(current)
        ? current.finds
        : [];
    clear.hidden = asked === undefined;
    submit.loading = current !== undefined && Outcome.$is("Searching")(current);
    results.replaceChildren();
    status.replaceChildren();
    status.removeAttribute("data-heard");
    root.hidden = form.hidden && asked === undefined;
    offerViewerPlay();

    if (current === undefined) return;

    Outcome.$match(current, {
      Searching: searching,
      Found: matches,
      Failed: ({ words, tone }) => failed(words, tone),
    });
  };

  const hasFailed = () =>
    outcome !== undefined && Outcome.$is("Failed")(outcome);

  /** Shows the box only while search is on. A failure to ask leaves it as it was. */
  const checkOn = async () => {
    const settings = await call((api) => api.sources.settings()).catch(
      () => undefined,
    );

    if (settings === undefined) return;

    const on = settings.search.enabled;
    const turnedOff = !on && !form.hidden;

    form.hidden = !on;

    // Results from before it was turned off give way to the server's words
    if (turnedOff && asked !== undefined) void search(asked);
    else draw();
  };

  const search = async (q: string) => {
    const mine = ++run;

    asked = q;
    outcome = Outcome.Searching();
    draw();

    const next = await ask(q);

    if (mine !== run) return;

    outcome = next;

    if (Outcome.$is("Failed")(next) && next.off) form.hidden = true;

    draw();
  };

  const reset = () => {
    run++;
    asked = undefined;
    outcome = undefined;
    draw();
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();

    const q = input.value.trim();

    // The same words again ask again, such as once a download has finished
    if (q !== "" && q === asked) void search(q);
    else options.onSearch(q === "" ? undefined : q);
  });

  clear.addEventListener("click", () => {
    input.value = "";
    options.onSearch(undefined);
    input.focus();
  });

  viewer.addEventListener("gw-image-change", offerViewerPlay);

  viewerPlay.addEventListener("click", () => {
    const found = shown[viewer.index];

    viewer.close();

    if (found !== undefined) play(found);
  });

  return {
    element: root,
    open: (q) => {
      input.value = q ?? "";
      viewer.close();

      if (q === undefined) reset();
      else if (q !== asked || hasFailed()) void search(q);

      void checkOn();
    },
    refresh: () => {
      if (asked !== undefined && hasFailed()) void search(asked);
      else draw();

      void checkOn();
    },
    leave: () => viewer.close(),
  };
};
