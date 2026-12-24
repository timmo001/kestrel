/**
 * What's new: the newest releases' notes, as the server reads them from
 * GitHub, and the dot that says an update's notes haven't been looked at on
 * this device. The version whose notes were last shown is kept in the
 * browser, so the dot goes on every open tab at once.
 */
import "@timmo001/groundwork-ui/define/gw-markdown.ts";
import { getStorage } from "@timmo001/groundwork-ui/storage.ts";
import { compareVersions } from "@timmo001/groundwork-tokens/changelog";
import { version } from "@timmo001/kestrel-core";
import type { Release, ReleaseList } from "@timmo001/kestrel-server/api";
import { Effect, Option, Predicate, Schema } from "effect";
import { call } from "./api.ts";
import { dayFormat, element } from "./shared.ts";

const storageKey = "kestrel:whats-new:seen";

/** A development build is no release, so it has no dot or labels. */
const released = version !== "0.0.0";

const repository = "https://github.com/timmo001/kestrel";

const storage = getStorage();

const decodeSeen = Schema.decodeUnknownOption(Schema.String);

/** The version seen last. A new device starts at the running one. */
const seenVersion = () => {
  const kept = Option.getOrUndefined(decodeSeen(storage.get(storageKey)));

  if (kept !== undefined) return kept;

  storage.set(storageKey, version);

  return version;
};

const unseen = () => released && compareVersions(version, seenVersion()) > 0;

/** A dot that shows while there are notes to see. */
export const whatsNewDot = () => {
  const dot = element("gw-dot");

  const show = () => {
    dot.hidden = !unseen();
  };

  dot.className = "whats-new-dot";
  dot.setAttribute("tone", "accent");
  dot.setAttribute("label", "New release notes");
  storage.subscribe(storageKey, show);
  show();

  return dot;
};

/** `#123` and `owner/repo#123`, but not the end of a longer word or path. */
const reference = /(?<![\w./#&-])([\w-]+\/[\w.-]+)?#(\d+)\b/g;

/**
 * Links the references in rendered notes to their issue or pull request, as
 * GitHub does on a release's own page, leaving code and links as they are.
 * GitHub sends an issue's link on to the pull request when that's what it is.
 */
const linkReferences = (notes: Node) => {
  const walker = document.createTreeWalker(notes, NodeFilter.SHOW_TEXT);
  const texts: Array<Text> = [];

  while (walker.nextNode() !== null) {
    const text = walker.currentNode;

    if (
      text instanceof Text &&
      text.parentElement?.closest("a, code, pre, style") === null
    ) {
      texts.push(text);
    }
  }

  for (const text of texts) {
    const parts: Array<Node | string> = [];
    let end = 0;

    for (const match of text.data.matchAll(reference)) {
      const [found, other, number] = match;
      const link = element("a", found);

      link.href = `${other === undefined ? repository : `https://github.com/${other}`}/issues/${number}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      parts.push(text.data.slice(end, match.index), link);
      end = match.index + found.length;
    }

    if (parts.length > 0) text.replaceWith(...parts, text.data.slice(end));
  }
};

/** A release's notes, with their references linked as they're drawn. */
const notesOf = (release: Release) => {
  const markdown = element("gw-markdown");
  const root = markdown.shadowRoot;

  // It draws long notes over several frames
  if (root !== null) {
    new MutationObserver(() => linkReferences(root)).observe(root, {
      childList: true,
      subtree: true,
    });
  }

  markdown.content = release.notes;

  return markdown;
};

const chip = (text: string, tone: "accent" | "success" | "neutral") => {
  const made = element("gw-chip", text);

  made.setAttribute("tone", tone);
  made.setAttribute("size", "small");

  return made;
};

/** How a release stands against what's running and what was last seen. */
const chipsOf = (release: Release, seen: string) => {
  if (!released) return [];

  const newer = compareVersions(release.version, version);

  if (newer > 0) return [chip("Not installed yet", "neutral")];

  return [
    ...(compareVersions(release.version, seen) > 0
      ? [chip("New", "accent")]
      : []),
    ...(newer === 0 ? [chip("You have this", "success")] : []),
  ];
};

const cardOf = (release: Release, seen: string) => {
  const card = element("gw-card");
  const chips = element("div");
  const link = element("a", `${release.version} on GitHub`);

  card.setAttribute("heading", release.version);
  card.setAttribute("description", dayFormat.format(new Date(release.date)));
  card.setAttribute("level", "3");
  chips.slot = "actions";
  chips.className = "whats-new-chips";
  chips.append(...chipsOf(release, seen));
  link.slot = "footer";
  link.href = release.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  card.append(chips, notesOf(release), link);

  return card;
};

const loading = () => {
  const card = element("gw-card");

  card.setAttribute("loading", "");
  card.setAttribute("lines", "8");

  return card;
};

export const whatsNewPage = () => {
  const section = document.querySelector('section.page[data-page="whats-new"]');
  const body = element("gw-stack");

  /** Counts each arrival and departure, so a late answer is left alone. */
  let visit = 0;
  let failedOffline = false;

  section?.append(body);

  const failed = (message: string) => {
    const alert = element("gw-alert");
    const retry = element("gw-button", "Try again");

    failedOffline = !navigator.onLine;
    alert.setAttribute("tone", "danger");
    alert.setAttribute(
      "heading",
      failedOffline ? "You're offline" : "Couldn't load the release notes",
    );
    alert.textContent = failedOffline
      ? "The release notes show once you're back online."
      : message;
    retry.slot = "actions";
    retry.addEventListener("click", () => void open());
    alert.append(retry);
    body.replaceChildren(alert);
  };

  const shown = (list: ReleaseList) => {
    const seen = seenVersion();
    const older = element("a", "Older releases on GitHub");

    older.href = list.more;
    older.target = "_blank";
    older.rel = "noopener noreferrer";
    body.replaceChildren(
      ...list.releases.map((release) => cardOf(release, seen)),
      older,
    );

    // Only forwards, so a server put back to an older version has no dot
    if (released && compareVersions(version, seen) > 0) {
      storage.set(storageKey, version);
    }
  };

  const open = async () => {
    const opened = ++visit;

    failedOffline = false;
    body.replaceChildren(loading());

    await call((api) =>
      api.releases.list().pipe(
        Effect.tap((list) =>
          Effect.sync(() => {
            if (opened === visit) shown(list);
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (opened !== visit) return;

            failed(
              Predicate.isTagged(error, "ReleasesUnavailable")
                ? `${error.message}.`
                : "The server can't be reached.",
            );
          }),
        ),
      ),
    );
  };

  window.addEventListener("online", () => {
    if (failedOffline) void open();
  });

  return {
    open: () => void open(),
    close: () => {
      visit++;
      failedOffline = false;
    },
  };
};
