/**
 * Checks the ways alerts could go wrong without anyone noticing: a flood
 * from a busy camera, a device getting alerts it turned off, or none of
 * those it should get by default, sounds playing for the wrong kinds, and a
 * live alert that never ends on the phone.
 */
import type { CameraEvent } from "@timmo001/kestrel-core";
import { expect, test } from "bun:test";
import { Duration, Option, Struct } from "effect";
import {
  alertOf,
  cooledDown,
  cooldown,
  cooldownKey,
  defaultRules,
  endOf,
  liveFor,
  payloadOf,
  playsSound,
  startOf,
  wants,
} from "./Alerts.ts";

const event = (overrides: Partial<CameraEvent> = {}): CameraEvent => ({
  source: "reolink-front-door",
  camera: "reolink-front-door/1",
  kind: "person",
  active: true,
  time: "2026-12-04T14:04:01",
  receivedAt: "2026-12-04T14:04:01.000Z",
  ...overrides,
});

const alertFor = (overrides: Partial<CameraEvent> = {}) => {
  const found = event(overrides);
  const start = startOf(found);

  if (Option.isNone(start)) throw new Error("It doesn't alert");

  return alertOf(found, start.value, "Front Door", "2026-12-04T14:04:02Z");
};

test("only a start of a camera's motion, PIR or detection alerts, or a parcel", () => {
  expect(Option.isSome(startOf(event()))).toBe(true);
  expect(Option.isNone(startOf(event({ active: false })))).toBe(true);
  expect(Option.isNone(startOf(event({ active: null })))).toBe(true);
  expect(Option.isSome(startOf(event({ kind: "parcel", active: null })))).toBe(
    true,
  );
  expect(Option.isNone(startOf(event({ camera: null })))).toBe(true);
  expect(Option.isNone(startOf(event({ kind: "video loss" })))).toBe(true);
});

test("an alert names the camera, opens it on Live and has its recording from just before it", () => {
  const alert = alertFor({ zone: "Drive" });

  expect(alert.title).toBe("Person at Front Door");
  expect(alert.body).toBe("In Drive");
  expect(alert.zone).toBe("Drive");
  expect(alert.tag).toBe("reolink-front-door/1:person");

  const live = new URL(alert.link, "http://kestrel/");

  expect(live.pathname).toBe("/");
  expect(live.searchParams.get("camera")).toBe("reolink-front-door/1");

  const recording = new URL(alert.recording ?? "", "http://kestrel/");

  expect(recording.pathname).toBe("/recordings");
  expect(recording.searchParams.get("camera")).toBe("reolink-front-door/1");
  expect(recording.searchParams.get("date")).toBe("2026-12-04");
  expect(recording.searchParams.get("at")).toBe("2026-12-04T14:03:56");

  // Live first, then the recording, as the notification's buttons
  expect(payloadOf(alert, true).actions).toEqual([
    { title: "Live", link: alert.link },
    { title: "Recording", link: alert.recording ?? "" },
  ]);
});

test("a push says its kind and whether the device plays its sound, for the Android app's channels", () => {
  const alert = alertFor();

  expect(payloadOf(alert, true).data).toEqual({
    kind: "person",
    camera: "reolink-front-door/1",
    frame: "api/cameras/reolink-front-door/1/frame",
    sound: "true",
  });
  expect(payloadOf(alert, false).data?.["sound"]).toBe("false");
});

test("a live alert is ongoing from its start, then a quiet one in its place says how long it lasted", () => {
  const alert = Struct.assign(alertFor({ zone: "Drive" }), {
    image: "api/alerts/pictures/abc",
  });

  const live = payloadOf(alert, true, { live: 1_000 });

  expect(live.image).toBe("api/alerts/pictures/abc");
  expect(live.level).toBe("alert");
  expect(live.ongoing).toEqual({
    id: alert.tag,
    status: "In Drive",
    started: 1_000,
  });

  const ended = payloadOf(endOf(alert, 83_000, false), true, { quiet: true });

  // The same tag, so it takes the live one's place, without a sound
  expect(ended.tag).toBe(live.tag);
  expect(ended.level).toBe("passive");
  expect(ended.ongoing).toBeUndefined();
  expect(ended.image).toBe(alert.image);
  expect(ended.body).toBe("In Drive, ended after 1 min 23 s");

  expect(endOf(alertFor(), Duration.toMillis(liveFor), true).body).toBe(
    "Still going after 5 min",
  );
});

test("only someone at the door and a parcel play a sound until a device picks its own", () => {
  const rules = defaultRules("phone");

  expect(playsSound(rules, alertFor())).toBe(true);
  expect(playsSound(rules, alertFor({ kind: "parcel", active: null }))).toBe(
    true,
  );
  expect(playsSound(rules, alertFor({ kind: "vehicle" }))).toBe(false);

  const picked = Struct.assign(rules, { sounds: ["vehicle" as const] });

  expect(playsSound(picked, alertFor({ kind: "vehicle" }))).toBe(true);
  expect(playsSound(picked, alertFor())).toBe(false);
});

test("a camera alerts a kind once every five minutes in each zone", () => {
  const key = cooldownKey("swann/1", "motion", undefined);
  const now = 1_000_000;
  const sent = new Map([[key, now]]);
  const wait = Duration.toMillis(cooldown);

  expect(cooledDown(new Map(), key, now)).toBe(true);
  expect(cooledDown(sent, key, now + wait - 1)).toBe(false);
  expect(cooledDown(sent, key, now + wait)).toBe(true);
  expect(cooledDown(sent, cooldownKey("swann/1", "PIR", undefined), now)).toBe(
    true,
  );
  expect(
    cooledDown(sent, cooldownKey("swann/2", "motion", undefined), now),
  ).toBe(true);

  // A car on the road doesn't hold back one on the drive
  expect(cooledDown(sent, cooldownKey("swann/1", "motion", "Drive"), now)).toBe(
    true,
  );
});

test("a kind limited to zones only alerts from them", () => {
  const rules = {
    client: "phone",
    attention: true,
    cameras: [
      {
        camera: "reolink-front-door/1",
        kinds: ["person" as const, "vehicle" as const],
        zones: [{ kind: "vehicle" as const, zones: ["Drive"] }],
      },
    ],
  };

  expect(wants(rules, alertFor({ kind: "vehicle", zone: "Drive" }))).toBe(true);
  expect(wants(rules, alertFor({ kind: "vehicle", zone: "Path" }))).toBe(false);
  expect(wants(rules, alertFor({ kind: "vehicle" }))).toBe(false);

  // Other kinds still alert from anywhere
  expect(wants(rules, alertFor({ kind: "person" }))).toBe(true);
});

test("a device that saved no rules gets all but plain motion", () => {
  const rules = defaultRules("phone");

  expect(wants(rules, alertFor())).toBe(true);
  expect(wants(rules, alertFor({ kind: "PIR" }))).toBe(true);
  expect(wants(rules, alertFor({ kind: "motion" }))).toBe(false);
});

test("a device's own kinds for a camera replace the default ones", () => {
  const rules = {
    client: "phone",
    attention: false,
    cameras: [{ camera: "reolink-front-door/1", kinds: ["motion" as const] }],
  };

  expect(wants(rules, alertFor({ kind: "motion" }))).toBe(true);
  expect(wants(rules, alertFor())).toBe(false);

  // A camera it lists nothing for still takes the default ones
  expect(
    wants(
      rules,
      alertFor({ source: "swann", camera: "swann/1", kind: "person" }),
    ),
  ).toBe(true);

  const attention = {
    title: "Kestrel",
    camera: null,
    kind: "attention" as const,
    link: "./",
    tag: "disk",
    at: "2026-12-04T14:04:02Z",
  };

  expect(wants(rules, attention)).toBe(false);
  expect(wants(defaultRules("phone"), attention)).toBe(true);
});
