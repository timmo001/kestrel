/**
 * Where go2rtc is told to read a sub stream the source reads itself.
 *
 * @module
 */
import { CameraId } from "@timmo001/kestrel-core";
import { expect, test } from "bun:test";
import { Redacted, Stream } from "effect";
import { streamsOf } from "./Go2rtc.ts";

test("a source's own sub stream comes before RTSP, filtered to one track each", () => {
  const streams = streamsOf(
    {
      camera: CameraId.make("reolink-door/1"),
      main: Redacted.make("rtsp://camera/main"),
      sub: Redacted.make("rtsp://camera/sub"),
      sound: true,
      ownSub: Stream.empty,
    },
    (name) => `own/${name}`,
  );

  // A plain RTSP address in place of either would bring its sound back
  expect(Object.fromEntries(streams)["reolink-door_1_sub"]).toEqual([
    "own/reolink-door_1_sub",
    "rtsp://camera/main#media=audio",
    "rtsp://camera/sub#media=video",
  ]);
});
