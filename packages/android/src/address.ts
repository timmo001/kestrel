/** Kestrel's address, from what was typed or a pairing link. */
import type { PairingLink } from "@timmo001/groundwork-pwa/pairing";

/** An address, its path kept, as Kestrel can be served under one, such as Home Assistant's. */
export const readAddress = (text: string): URL | undefined => {
  if (!URL.canParse(text)) return undefined;

  const url = new URL(text);

  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;

  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;

  url.search = "";
  url.hash = "";

  return url;
};

/** The app's root, from the Pair page a pairing link opens. */
export const rootOf = ({ service }: PairingLink) => {
  const address = readAddress(service);

  if (address !== undefined)
    address.pathname = address.pathname.replace(/\/pair\/$/u, "/");

  return address;
};
