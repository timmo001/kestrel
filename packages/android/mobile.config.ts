/**
 * The Android shell's config: every default on, with Kestrel's name on its
 * notification channels. The app's own Kotlin adds a channel for each kind
 * of alert, with its sound, beside these.
 */
import { defineMobileConfig } from "@timmo001/groundwork-mobile";

export default defineMobileConfig({
  labels: { notifications: "Kestrel" },
});
