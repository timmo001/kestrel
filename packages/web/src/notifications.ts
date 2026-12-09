/**
 * The Notifications panel in Settings, for this device alone: whether its
 * browser gets alerts pushed to it, with Notify me and Stop notifying, or
 * that the desktop app shows them itself; then what it's alerted to, which
 * is what needs you, such as a lost connection, and each camera's kinds of
 * event, and which of those play a sound. Changes save as they're made, by
 * the push client id this browser keeps, so each device has its own. In the
 * Android app, alerts come through the app's own push instead, and the
 * picked sounds play even while the app is closed.
 */
import {
  AlertKind,
  defaultAlertKinds,
  defaultAlertSounds,
  type AlertCamera,
  type AnyAlertKind,
  type AlertRules,
  type AlertSettings,
  type CameraAlerts,
  type KindZones,
} from "@timmo001/kestrel-server/api";
import {
  pushState,
  subscribePush,
  unsubscribePush,
  type PushState,
} from "@timmo001/groundwork-pwa/view";
import { playSound } from "./alert-sounds.ts";
import type { AndroidApp } from "./android-app.ts";
import { call } from "./api.ts";
import { phBell, phBellRinging, phBellSlash, phPlay } from "./icons.ts";
import { group } from "./settings.ts";
import { element, find } from "./shared.ts";

export interface NotificationsPanel {
  /** Reads where this browser's push stands and its rules, and shows them. */
  readonly start: () => Promise<void>;
  /** Whether this device's rules play a kind's sound. */
  readonly plays: (kind: AnyAlertKind) => boolean;
}

const clientKey = "kestrel:push-client";

// From getRandomValues, as randomUUID is only there over HTTPS or on
// localhost, and the page is also served over plain HTTP on the network
const clientId =
  localStorage.getItem(clientKey) ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

localStorage.setItem(clientKey, clientId);

const pushService = {
  // The app's root, whichever page it was opened on
  service: new URL("./", document.baseURI).href,
  client: {
    id: clientId,
    name: navigator.platform || "Browser",
    platform: "web" as const,
  },
};

/** What each kind is called on the page. */
const kindNames: Record<AlertKind, string> = {
  motion: "Motion",
  PIR: "PIR",
  person: "People",
  vehicle: "Vehicles",
  animal: "Animals",
  parcel: "Parcels",
};

/** Every kind that can play a sound, in the order the Sounds group lists them: the door first. */
const soundKinds: ReadonlyArray<AnyAlertKind> = [
  "person",
  "parcel",
  "vehicle",
  "animal",
  "motion",
  "PIR",
  "attention",
];

/** What each kind's sound is called on the page. */
const soundNames: Record<AnyAlertKind, string> = {
  ...kindNames,
  attention: "Problems with the server",
};

/** The kinds Kestrel's detector finds, which carry a zone and can be limited to one. */
const detectedKinds: ReadonlyArray<AlertKind> = [
  "person",
  "vehicle",
  "animal",
  "parcel",
];

const listFormat = new Intl.ListFormat(undefined, { type: "conjunction" });

/** What the device's part says for where push stands in the Android app. */
const androidPushText = (state: PushState) => {
  switch (state) {
    case "subscribed":
      return "Alerts come to this phone, even while Kestrel is closed.";

    case "default":
      return "Get alerts on this phone, even while Kestrel is closed.";

    case "denied":
      return "Notifications are off for Kestrel. Turn them on in the phone's settings for the app to get alerts.";

    case "unsupported":
      return "This app can't get notifications.";
  }
};

/** What the device's part says for where push stands, or that the app shows alerts itself. */
const pushText = (
  state: PushState,
  app: boolean,
  android: AndroidApp | undefined,
) => {
  if (app) return "The desktop app shows alerts itself, as they happen.";

  if (android !== undefined) return androidPushText(state);

  switch (state) {
    case "subscribed":
      return "Alerts are pushed to this browser, even while Kestrel isn't open.";

    case "default":
      return "Get alerts on this browser, even while Kestrel isn't open.";

    case "denied":
      return "Notifications are blocked for this site. Allow them in the browser's site settings to get alerts.";

    case "unsupported":
      return window.isSecureContext
        ? "This browser can't get notifications. On an iPhone or iPad, add Kestrel to the Home Screen first."
        : "Browsers only allow notifications on a secure address. Open Kestrel over HTTPS, or use the desktop app.";
  }
};

const button = (text: string, icon: string) => {
  const created = element("gw-button", text);

  created.setAttribute("icon", icon);
  created.setAttribute("appearance", "outlined");
  created.setAttribute("variant", "neutral");

  return created;
};

export const notificationsPanel = (
  worker: Promise<ServiceWorkerRegistration | undefined>,
  androidApp: Promise<AndroidApp | undefined>,
): NotificationsPanel => {
  const panel = find("gw-expansion", "settings-notifications");

  /** Where this device's push stands: the app's own in the Android app, else the browser's. */
  const currentPushState = async (): Promise<PushState> => {
    const android = await androidApp;

    return android === undefined
      ? pushState(await worker)
      : android.mobile.pushState();
  };

  /** Starts or stops this device's push, through the app or the browser. */
  const setPush = async (on: boolean) => {
    const android = await androidApp;

    if (android !== undefined) {
      const options = android.pushOptions(clientId);

      if (on) await android.mobile.subscribePush(options);
      else await android.mobile.unsubscribePush(options);

      return;
    }

    const found = await worker;

    if (on) await subscribePush(found, pushService);
    else await unsubscribePush(found, pushService);
  };

  // Always with its sounds, the default ones until this device saves its own
  let rules: Required<AlertRules> = {
    client: clientId,
    attention: true,
    cameras: [],
    sounds: defaultAlertSounds,
  };

  const save = () =>
    call((api) => api.alerts.save({ payload: rules })).catch(() => undefined);

  /**
   * A camera's kinds, with a box for each, and where the camera has zones, a
   * choice of where each detection alerts from. Each saves as it changes.
   */
  const cameraRow = (camera: AlertCamera) => {
    const row = element("section");

    row.className = "settings-group notifications-camera";
    row.append(element("h5", camera.name));

    const kinds = element("gw-row");

    const own = () =>
      rules.cameras.find((each) => each.camera === camera.camera);

    const current = () => own()?.kinds ?? defaultAlertKinds;

    const limits = () => own()?.zones ?? [];

    const update = (next: CameraAlerts) => {
      rules = {
        client: rules.client,
        attention: rules.attention,
        cameras: [
          ...rules.cameras.filter((each) => each.camera !== camera.camera),
          next,
        ],
        sounds: rules.sounds,
      };
      void save();
    };

    const keep = (
      kinds: ReadonlyArray<AlertKind>,
      zones: ReadonlyArray<KindZones>,
    ): CameraAlerts =>
      zones.length === 0
        ? { camera: camera.camera, kinds }
        : { camera: camera.camera, kinds, zones };

    kinds.append(
      ...camera.kinds.map((kind) => {
        const box = element("gw-checkbox");

        box.label = kindNames[kind];
        box.checked = current().includes(kind);
        box.addEventListener("change", () => {
          const before = current();

          // Kinds it doesn't report now stay as they were, in case it does later
          const next = AlertKind.literals.filter((each) =>
            each === kind ? box.checked : before.includes(each),
          );

          update(keep(next, limits()));
        });

        return box;
      }),
    );

    row.append(kinds);

    const zoned = camera.kinds.filter((kind) => detectedKinds.includes(kind));

    if (camera.zones.length > 0 && zoned.length > 0) {
      const places = element("gw-row");

      places.append(
        ...zoned.map((kind) => {
          const field = element("gw-select");

          field.label = `${kindNames[kind]} from`;
          field.options = [
            { value: "", label: "Anywhere" },
            ...camera.zones.map((zone) => ({ value: zone, label: zone })),
          ];
          field.value =
            limits().find((each) => each.kind === kind)?.zones[0] ?? "";
          field.addEventListener("change", () => {
            const others = limits().filter((each) => each.kind !== kind);

            update(
              keep(
                current(),
                field.value === ""
                  ? others
                  : [...others, { kind, zones: [field.value] }],
              ),
            );
          });

          return field;
        }),
      );

      row.append(places);
    }

    return row;
  };

  /** A kind's sound: a box to turn it on or off, and a button to hear it. */
  const soundRow = (kind: AnyAlertKind) => {
    const row = element("gw-row");
    const box = element("gw-checkbox");
    const hear = element("gw-button");

    box.label = soundNames[kind];
    box.checked = rules.sounds.includes(kind);
    box.addEventListener("change", () => {
      rules = {
        client: rules.client,
        attention: rules.attention,
        cameras: rules.cameras,
        sounds: soundKinds.filter((each) =>
          each === kind ? box.checked : rules.sounds.includes(each),
        ),
      };
      void save();
    });

    hear.setAttribute("icon", phPlay);
    hear.setAttribute("label", `Hear the sound for ${soundNames[kind]}`);
    hear.setAttribute("appearance", "plain");
    hear.setAttribute("variant", "neutral");
    hear.setAttribute("size", "small");
    hear.addEventListener("click", () => playSound(kind));

    row.append(box, hear);

    return row;
  };

  const show = (
    state: PushState,
    settings: AlertSettings | undefined,
    android: AndroidApp | undefined,
  ) => {
    if (panel === null) return;

    const app = settings?.app ?? false;
    const actions = element("gw-row");

    if (!app && state === "default") {
      const notify = button("Notify me", phBell);

      notify.addEventListener("click", () => {
        void setPush(true).then(load);
      });
      actions.append(notify);
    }

    if (!app && state === "subscribed") {
      const stop = button("Stop notifying", phBellSlash);

      stop.addEventListener("click", () => {
        void setPush(false).then(load);
      });
      actions.append(stop);
    }

    const parts = [
      group("This device", pushText(state, app, android), actions),
    ];

    // Rules only mean something where alerts can arrive
    if (
      settings !== undefined &&
      (app || state === "subscribed" || state === "default")
    ) {
      const attention = element("gw-switch");

      attention.label = "Problems with the server";
      attention.hint =
        "Such as a source losing its connection or a disk failing";
      attention.checked = rules.attention;
      attention.addEventListener("change", () => {
        rules = {
          client: rules.client,
          attention: attention.checked,
          cameras: rules.cameras,
          sounds: rules.sounds,
        };
        void save();
      });

      // Cameras with nothing to alert about share a line, rather than a row each
      const quiet = settings.cameras
        .filter((camera) => camera.kinds.length === 0)
        .map((camera) => camera.name);

      const rows = settings.cameras
        .filter((camera) => camera.kinds.length > 0)
        .map(cameraRow);

      if (quiet.length > 0) {
        rows.push(
          element(
            "p",
            `${listFormat.format(quiet)} ${quiet.length === 1 ? "hasn't" : "haven't"} reported anything to alert about yet.`,
          ),
        );
      }

      parts.push(
        group(
          "What to alert about",
          "For this device only. Changes save as you make them, and a camera alerts each kind at most once every five minutes.",
          attention,
          ...rows,
        ),
      );

      // Sounds come with the alerts, so only once they arrive here
      if (app || state === "subscribed") {
        parts.push(
          group(
            "Sounds",
            app
              ? "Which alerts play a sound as the desktop app shows them."
              : android !== undefined
                ? "Which alerts play their own sound on this phone, even while Kestrel is closed. The rest make the phone's usual notification sound."
                : "Which alerts play a sound while Kestrel is open on this device. Your phone or computer still makes its own notification sound.",
            ...soundKinds.map(soundRow),
          ),
        );

        if (settings.cameras.length > 0) {
          parts.push(testGroup(settings.cameras));
        }
      }
    }

    panel.replaceChildren(...parts);
  };

  /**
   * A test alert from one of the cameras, as it would arrive here for real:
   * its name, picture, this device's sound pick and its buttons, live for a
   * moment for a kind that stays live, to this device alone.
   */
  const testGroup = (cameras: ReadonlyArray<AlertCamera>) => {
    const pickCamera = element("gw-select");
    const pickKind = element("gw-select");
    const send = button("Send a test alert", phBellRinging);
    const result = element("p");

    const kindsOf = (id: string) => {
      const reported = cameras.find((each) => each.camera === id)?.kinds ?? [];

      return reported.length > 0 ? reported : AlertKind.literals;
    };

    const showKinds = () => {
      const kinds = kindsOf(pickCamera.value);

      pickKind.options = kinds.map((kind) => ({
        value: kind,
        label: kindNames[kind],
      }));
      pickKind.value = kinds.includes("person") ? "person" : (kinds[0] ?? "");
    };

    pickCamera.label = "Camera";
    pickCamera.options = cameras.map((camera) => ({
      value: camera.camera,
      label: camera.name,
    }));
    pickCamera.value = cameras[0]?.camera ?? "";
    pickCamera.addEventListener("change", showKinds);

    pickKind.label = "Kind";
    showKinds();

    result.hidden = true;

    send.addEventListener("click", () => {
      const kind = AlertKind.literals.find((each) => each === pickKind.value);

      if (kind === undefined) return;

      send.disabled = true;

      void call((api) =>
        api.alerts.test({
          payload: { client: clientId, camera: pickCamera.value, kind },
        }),
      )
        .then(
          (alert) => `Sent "${alert.title}". It should arrive in a moment.`,
          () => "The test alert couldn't be sent. Try again in a moment.",
        )
        .then((text) => {
          result.textContent = text;
          result.hidden = false;
          send.disabled = false;
        });
    });

    const row = element("gw-row");

    row.append(pickCamera, pickKind);

    const actions = element("gw-row");

    actions.append(send);

    return group(
      "Test alert",
      "Sends this device an alert from a real camera now, with its picture, sound and buttons, as one would arrive. A person, vehicle, animal or motion stays live for 20 seconds, then ends. Only this device gets it.",
      row,
      actions,
      result,
    );
  };

  const load = async () => {
    const [state, settings, android] = await Promise.all([
      currentPushState(),
      call((api) => api.alerts.rules({ query: { client: clientId } })).catch(
        () => undefined,
      ),
      androidApp,
    ]);

    if (settings !== undefined) {
      rules = {
        client: settings.rules.client,
        attention: settings.rules.attention,
        cameras: settings.rules.cameras,
        sounds: settings.rules.sounds ?? defaultAlertSounds,
      };
    }

    show(state, settings, android);
  };

  return { start: load, plays: (kind) => rules.sounds.includes(kind) };
};
