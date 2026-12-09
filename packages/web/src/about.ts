/**
 * The About card at the end of Settings: this page's version and when it
 * was built, the server it's talking to and the version that runs, and
 * links to the docs and the release's notes.
 */
import { version } from "@timmo001/kestrel-core";
import type { Fact } from "@timmo001/groundwork-ui";
import { call } from "./api.ts";
import { phBookOpen, phQuestionMark } from "./icons.ts";
import { dateTimeFormat, find } from "./shared.ts";

export interface AboutPanel {
  /** Asks the server who it is, and shows it beside this page's version. */
  readonly start: () => Promise<void>;
}

/** When the page was built, set by the build; a page that wasn't built has none. */
const built = process.env.KESTREL_BUILT;

const releaseNotes = `https://github.com/timmo001/kestrel/releases/tag/${version}`;

/** The docs: the desktop app sets the ones built into it, which read offline. */
const docsUrl = () =>
  document.documentElement.dataset.docs ?? "https://kestrel.timmo.dev/";

export const aboutPanel = (): AboutPanel => {
  const facts = find("gw-facts", "about-facts");
  const docs = find("gw-button", "about-docs");
  const notes = find("gw-button", "about-notes");

  docs?.setAttribute("icon", phQuestionMark);
  docs?.addEventListener("click", () => {
    window.open(docsUrl(), "_blank", "noopener");
  });

  notes?.setAttribute("icon", phBookOpen);
  notes?.addEventListener("click", () => {
    window.open(releaseNotes, "_blank", "noopener");
  });

  const page: ReadonlyArray<Fact> = [
    { label: "Version", value: version },
    ...(built === undefined
      ? []
      : [{ label: "Built", value: dateTimeFormat.format(new Date(built)) }]),
  ];

  const start = async () => {
    const server = await call((api) => api.devices.server()).catch(
      () => undefined,
    );

    if (facts === null) return;

    facts.items = [
      ...page,
      ...(server === undefined
        ? [{ label: "Server", value: "Can't be reached" }]
        : [
            { label: "Server", value: server.name },
            {
              label: "Server version",
              value:
                server.version === version
                  ? server.version
                  : `${server.version}, not this page's ${version}`,
            },
            { label: "Server id", value: server.id },
          ]),
    ];
    facts.loading = false;
  };

  return { start };
};
