/**
 * The alert sounds while Kestrel is open: the service worker passes each
 * pushed alert on to an open page, which plays the sound for its kind when
 * this device's rules pick it. Browsers only let a page play sound once
 * it's been clicked or typed in, so until then a sound is skipped quietly.
 * The desktop app plays them itself, from the same files.
 */
import { AnyAlertKind } from "@timmo001/kestrel-server/api";
import { Schema } from "effect";
import { alertMessageType } from "./alert-message.ts";

const AlertMessage = Schema.Struct({
  type: Schema.Literal(alertMessageType),
  kind: AnyAlertKind,
});

const isAlertMessage = Schema.is(AlertMessage);

/** Where a kind's sound is, beside the app's page. */
const soundUrl = (kind: AnyAlertKind) =>
  new URL(`sounds/${kind}.wav`, document.baseURI).href;

/** Plays a kind's sound, or nothing where the browser won't play it yet. */
export const playSound = (kind: AnyAlertKind) => {
  void new Audio(soundUrl(kind)).play().catch(() => undefined);
};

/** Plays each pushed alert's sound when `plays` says this device wants it. */
export const followAlertSounds = (plays: (kind: AnyAlertKind) => boolean) => {
  if (!("serviceWorker" in navigator)) return;

  navigator.serviceWorker.addEventListener("message", (event) => {
    if (isAlertMessage(event.data) && plays(event.data.kind)) {
      playSound(event.data.kind);
    }
  });
};
