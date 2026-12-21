/**
 * The About section: the offer to install Kestrel as an app where the browser
 * can, the address the Android app opens with Change, this page's version and
 * when it was built, the server it's talking to and the version that runs,
 * and links to the docs and the release's notes.
 *
 * @module
 */
import { version } from "@timmo001/kestrel-core";
import type { Fact } from "@timmo001/groundwork-ui";
import type { AndroidApp } from "./android-app.ts";
import { call } from "./api.ts";
import { phBookOpen, phDownloadSimple, phQuestionMark } from "./icons.ts";
import type { InstallOffer } from "./install.ts";
import {
  button,
  group,
  marked,
  settingRow,
  type Describe,
} from "./settings-parts.ts";
import { dateTimeFormat, element } from "./shared.ts";

export interface AboutOptions {
  readonly describe: Describe;
  readonly install: InstallOffer;
  /** The Android app, when the page runs in it. */
  readonly androidApp: Promise<AndroidApp | undefined>;
  /** After the install offer or the app's address changes, so a search finds what's shown. */
  readonly onChange: () => void;
}

export interface AboutPanel {
  /** Asks the server who it is, and shows it beside this page's version. */
  readonly start: () => Promise<void>;
  /** The address the Android app opens, in the app alone. */
  readonly address: () => string | undefined;
}

/** When the page was built, set by the build; a page that wasn't built has none. */
const built = process.env.KESTREL_BUILT;

const releaseNotes = `https://github.com/timmo001/kestrel/releases/tag/${version}`;

const docsUrl = "https://kestrel.timmo.dev/";

export const aboutPanel = (
  container: HTMLElement,
  options: AboutOptions,
): AboutPanel => {
  const { describe, install } = options;
  const facts = element("gw-facts");
  const installSlot = element("div");
  const addressSlot = element("div");

  let address: string | undefined;

  facts.loading = true;

  const showInstall = () => {
    installSlot.hidden = !install.available();

    // Drawn once the browser can, so the catalogue has its words by then
    if (installSlot.hidden || installSlot.childElementCount > 0) return;

    const installButton = button("Install", phDownloadSimple);

    installButton.addEventListener("click", () => void install.install());
    installSlot.append(
      settingRow(describe("install"), "install", installButton),
    );
  };

  install.onChange(() => {
    showInstall();
    options.onChange();
  });
  showInstall();

  addressSlot.hidden = true;

  void options.androidApp.then((app) => {
    if (app === undefined) return;

    address = app.address;

    const change = button("Change");

    change.addEventListener("click", () => {
      void app.changeAddress();
    });
    addressSlot.replaceChildren(
      settingRow(describe("app-address"), "app-address", change),
    );
    addressSlot.hidden = false;
    options.onChange();
  });

  const docs = button("Docs", phQuestionMark);
  const notes = button("Release notes", phBookOpen);

  docs.addEventListener("click", () => {
    window.open(docsUrl, "_blank", "noopener");
  });
  notes.addEventListener("click", () => {
    window.open(releaseNotes, "_blank", "noopener");
  });

  const versionAbout = describe("about-version");

  container.replaceChildren(
    installSlot,
    addressSlot,
    marked(
      group(versionAbout.label, versionAbout.help, facts),
      "about-version",
    ),
    settingRow(describe("about-docs"), "about-docs", docs),
    settingRow(describe("about-notes"), "about-notes", notes),
  );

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

  return { start, address: () => address };
};
