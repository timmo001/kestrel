/**
 * The address page's script. The page asks for Kestrel's address, typed in
 * or read from a pairing code, and hands it to the app's Kotlin, which keeps
 * it and opens Kestrel there. Whatever signs in before Kestrel, such as a
 * login page, or Kestrel's own Pair page, shows in the app as in a browser.
 * When the address can't be reached, the app comes back here and says so.
 */
import "@fontsource-variable/mona-sans";
import "@timmo001/groundwork-tokens/themes.css";
import "./index.css";
import "@timmo001/groundwork-ui";
import { connectMobile } from "@timmo001/groundwork-mobile/view";
import {
  parsePairingLink,
  type PairingLink,
} from "@timmo001/groundwork-pwa/pairing";
import {
  pageTheme,
  themeOptions,
  type ThemeMode,
} from "@timmo001/groundwork-tokens/page";
import { GwCard, GwInput, on } from "@timmo001/groundwork-ui";
import { Schema } from "effect";
import mobileConfig from "../mobile.config.ts";
import { ownTheme, themeSettings } from "./theme.ts";

/** The address the app keeps, or none yet. */
const Address = Schema.Struct({ url: Schema.NullOr(Schema.String) });

const modes: ReadonlyArray<ThemeMode> = ["auto", "light", "dark", "darker"];

const page = pageTheme({ ...themeSettings, themes: [ownTheme] });

const picker = document.querySelector("gw-theme-picker");

// Kestrel's theme, and the phone's colours once the app passes them
if (picker !== null) {
  const render = () => {
    const { mode, theme, android } = page.state();

    picker.mode = mode;
    picker.theme = theme;
    picker.themes = [
      ...themeOptions([ownTheme], ""),
      ...(android === null
        ? []
        : [{ value: android.id, label: android.name, group: "Phone" }]),
    ];
  };

  page.subscribe(render);
  render();
  on(picker, "mode", (event) => {
    const mode = modes.find((each) => each === event.detail.mode);

    if (mode !== undefined) page.setMode(mode);
  });
  on(picker, "theme", (event) => page.setTheme(event.detail.id));
}

const mobile = await connectMobile(mobileConfig, {
  onAndroidTheme: (colors) => void page.setAndroidTheme(colors),
});

/** An element of the page, if it's there and of the type it should be. */
const find = <E extends Element>(
  selector: string,
  type: abstract new () => E,
): E | null => {
  const found = document.querySelector(selector);

  return found instanceof type ? found : null;
};

const form = find("form.address", HTMLFormElement);
const input = find("gw-input", GwInput);
const addressError = find(".address-error", HTMLElement);
const scanError = find(".scan-error", HTMLElement);
const unreachable = find("gw-card#unreachable", GwCard);

const say = (where: Element | null, message: string) => {
  if (where !== null) where.textContent = message;
};

/** What was typed, with `https://` added where there's no scheme. */
const withScheme = (typed: string) => {
  const trimmed = typed.trim();

  return /^[a-z][a-z\d+.-]*:\/\//iu.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
};

/** An address, its path kept, as Kestrel can be served under one, such as Home Assistant's. */
const readAddress = (text: string): URL | undefined => {
  if (!URL.canParse(text)) return undefined;

  const url = new URL(text);

  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;

  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;

  url.search = "";
  url.hash = "";

  return url;
};

/** The app's root, from the Pair page a pairing link opens. */
const rootOf = ({ service }: PairingLink) =>
  readAddress(new URL("./", service).href);

/** Whether an address is on the home network, which Android 17 asks about first. */
const onLocalNetwork = ({ hostname }: URL) =>
  /^(10|127)\./u.test(hostname) ||
  hostname.startsWith("192.168.") ||
  /^172\.(1[6-9]|2\d|3[01])\./u.test(hostname) ||
  /^\[(fc|fd|fe80)/iu.test(hostname) ||
  hostname.endsWith(".local") ||
  !hostname.includes(".");

/** Has the app keep an address and open it, at `page` when given. */
const open = async (address: URL, page?: string) => {
  if (onLocalNetwork(address) && (await mobile.localNetwork()) !== "granted") {
    say(
      addressError,
      "Kestrel is on your home network, so the app needs to be allowed to reach it. Allow it in the app's settings, then try again.",
    );

    return;
  }

  await mobile.call(
    "open",
    Schema.Boolean,
    page === undefined ? { url: address.href } : { url: address.href, page },
  );
};

form?.addEventListener("submit", (event) => {
  event.preventDefault();
  say(addressError, "");

  const typed = withScheme(input?.value ?? "");
  // A whole pairing link is read as a scanned one is
  const link = parsePairingLink(typed);
  const address = link === undefined ? readAddress(typed) : rootOf(link);

  if (address === undefined) {
    say(
      addressError,
      "That isn't an address. Type it as you would in a browser, such as https://kestrel.example.com.",
    );

    return;
  }

  void open(address, link === undefined ? undefined : typed);
});

document.querySelector("gw-button.scan")?.addEventListener("click", () => {
  say(scanError, "");

  void mobile
    .scanQr({ hint: "Scan the pairing code Kestrel shows" })
    .then((text) => {
      if (text === undefined) return;

      const link = parsePairingLink(text);

      if (link === undefined) {
        say(scanError, "That isn't one of Kestrel's pairing codes.");

        return;
      }

      const address = rootOf(link);

      if (address !== undefined) void open(address, text);
    })
    .catch(() =>
      say(
        scanError,
        "The camera didn't open. Allow the app to use it, or type the address instead.",
      ),
    );
});

const { url } = await mobile.call("address", Address);

if (url !== null && input !== null) input.value = url;

// The app comes back here when the address doesn't answer
if (
  url !== null &&
  unreachable !== null &&
  new URLSearchParams(location.search).has("unreachable")
) {
  unreachable.hidden = false;
  say(
    unreachable.querySelector(".status"),
    `Nothing answered at ${url}. Check that Kestrel is running and this phone is on a network that reaches it, or change the address below.`,
  );
  unreachable
    .querySelector("gw-button.retry")
    ?.addEventListener("click", () => {
      const address = readAddress(url);

      if (address !== undefined) void open(address);
    });
}
