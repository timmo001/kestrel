/**
 * The offer to install Kestrel as an app, where the browser can: Groundwork's
 * install banner until it's turned down once, and an Install row under About
 * in Settings for as long as the browser can, which is the only place left
 * to install from once the banner's dismissed.
 *
 * @module
 */
import type { Pwa } from "@timmo001/groundwork-pwa/view";
import { find } from "./shared.ts";

export interface InstallOffer {
  /** Keeps the banner back while `held`, such as on the Pair page. */
  readonly hold: (held: boolean) => void;
  /** Whether the browser can install Kestrel now. */
  readonly available: () => boolean;
  /** Offers the browser's install prompt. */
  readonly install: () => Promise<void>;
  /** Calls `listener` when the browser starts or stops being able to install. */
  readonly onChange: (listener: () => void) => void;
}

export const installOffer = (pwa: Pwa): InstallOffer => {
  const banner = find("gw-install-banner", "install");

  if (banner !== null) banner.pwa = pwa;

  return {
    hold: (held) => {
      if (banner !== null) banner.held = held;
    },
    available: () => pwa.canInstall(),
    // Through the banner, so turning the browser's prompt down here keeps the
    // banner down too
    install: async () => {
      await (banner?.install() ?? pwa.install());
    },
    onChange: (listener) => {
      window.addEventListener("gw-install-change", listener);
    },
  };
};
