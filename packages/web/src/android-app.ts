/**
 * The Android app around the page, when Kestrel opens in it: Groundwork's
 * shell, reached over its bridge. Outside the app this is nothing, and the
 * page goes on as a browser or installed PWA. In the app, alerts arrive
 * through the app's own push, a tapped alert opens its page in place, and
 * Settings can change the address the app opens.
 */
import {
  connectMobile,
  type Mobile,
  type MobilePushOptions,
} from "@timmo001/groundwork-mobile/view";
import { Schema } from "effect";

/** What the app tells the page about the phone. */
const Phone = Schema.Struct({
  /** Such as `Pixel 8`. */
  name: Schema.String,
});

/** The address the app opens. */
const Address = Schema.Struct({ url: Schema.String });

export interface AndroidApp {
  readonly mobile: Mobile;
  /** The phone's name, such as `Pixel 8`. */
  readonly phone: string;
  /** The address the app opens. */
  readonly address: string;
  /** Opens the app's address page, to change where it goes. */
  readonly changeAddress: () => Promise<void>;
  /** Where this phone subscribes to the server's alerts, by its push client id. */
  readonly pushOptions: (client: string) => MobilePushOptions;
}

export interface AndroidAppOptions {
  /** Opens a page of the app's own, such as a tapped alert's. */
  readonly onDeepLink: (url: string) => void;
}

/**
 * Connects to the app when the page runs in it, or answers `undefined`
 * where it doesn't.
 */
export const connectAndroidApp = async (
  options: AndroidAppOptions,
): Promise<AndroidApp | undefined> => {
  if (globalThis.groundworkShell === undefined) return undefined;

  const mobile = await connectMobile({}, { onDeepLink: options.onDeepLink });

  const [phone, address] = await Promise.all([
    mobile.call("phone", Phone),
    mobile.call("address", Address),
  ]);

  return {
    mobile,
    phone: phone.name,
    address: address.url,
    changeAddress: async () => {
      await mobile.call("changeAddress", Schema.Boolean);
    },
    pushOptions: (client) => ({
      // The app's root, whichever page it was opened on. The app's own
      // Kotlin signs the requests in the way the page is, through whatever
      // sits in front of the server
      service: new URL("./", document.baseURI).href,
      client: { id: client, name: phone.name, platform: "android" },
    }),
  };
};
