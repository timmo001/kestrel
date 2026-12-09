/**
 * The address page's theme settings, shared by the boot script the build
 * inlines and the page: Kestrel's own theme, as the web client starts with.
 * The build solves it from the web client's `kestrel.theme.json`.
 */
import kestrelTheme from "../../web/src/kestrel.theme.json";

export const themeSettings = {
  key: "kestrel:theme",
  defaultTheme: kestrelTheme.id,
} as const;

/** Kestrel's theme, and the phone's colours once the app passes them. */
export const ownTheme = { id: kestrelTheme.id, name: kestrelTheme.name };
