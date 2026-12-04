/**
 * Whether a Raysharp recorder's motion alarm was PIR, from the recordings
 * around it. Firmware SRV7.1.0 sends PIR as motion and names the channel's
 * recording mode as motion too; only the recording search says PIR.
 *
 * @module
 */
import type { LocalTime } from "@timmo001/kestrel-core";
import type { ChannelRecording } from "@timmo001/kestrel-protocol-raysharp";
import { toSeconds } from "./Stretches.ts";

/**
 * How far either side of an alarm a recording counts: the recorder starts
 * one about a second before its alarm, and one PIR file can end just before
 * the next alarm while the same thing still moves.
 */
const near = 5;

/** Whether any recording around `time` was made for PIR, or undefined while none covers it yet. */
export const sensedAt = (
  recordings: ReadonlyArray<ChannelRecording>,
  time: LocalTime,
): "motion" | "PIR" | undefined => {
  const at = toSeconds(time);

  const around = recordings.filter(
    (each) =>
      toSeconds(each.begin) <= at + near && toSeconds(each.end) >= at - near,
  );

  if (around.some((each) => each.reasons.includes("PIR"))) return "PIR";

  // A file that ended just before doesn't settle it: the one the alarm
  // starts may not be listed yet
  const covering = around.some((each) => toSeconds(each.end) >= at);

  return covering ? "motion" : undefined;
};
