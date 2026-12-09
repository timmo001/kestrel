/**
 * What the service worker posts to an open page as each alert is pushed, so
 * the page can play its sound. Kept apart from the page's own modules so the
 * worker's bundle stays small.
 */

/** The message's `type`. */
export const alertMessageType = "kestrel:alert";

/** The message: the alert's kind, as the push's data carries it, which the page checks before playing. */
export interface AlertMessage {
  readonly type: typeof alertMessageType;
  readonly kind: string;
}
