/**
 * The Devices section: the devices paired with the server, each with a
 * Remove button that asks first, and Pair a device, which opens Groundwork's
 * pairing screen by the button: a one-time code to copy, its countdown, and
 * where other devices can reach the server, the pairing link as a QR code
 * for a phone's camera or the Android app.
 *
 * @module
 */
import type { Device } from "@timmo001/kestrel-server/api";
import { call } from "./api.ts";
import { phPlus, phTrash } from "./icons.ts";
import {
  anchorOf,
  button,
  group,
  marked,
  settingRow,
  type Confirmation,
  type Describe,
} from "./settings-parts.ts";
import { dateTimeFormat, element } from "./shared.ts";

export interface DevicesOptions {
  readonly describe: Describe;
  readonly confirm: Confirmation;
  /** After the devices load or change, so the section's row can show how many. */
  readonly onCount: (count: number) => void;
}

export interface DevicesPanel {
  /** Loads the paired devices and shows them. */
  readonly start: () => Promise<void>;
}

const kindNames: Record<Device["kind"], string> = {
  browser: "Browser",
  desktop: "Desktop app",
  cli: "Command line",
  android: "Android app",
  "home-assistant": "Home Assistant",
};

const when = (time: string | undefined) =>
  time === undefined ? "Not yet" : dateTimeFormat.format(new Date(time));

export const devicesPanel = (
  container: HTMLElement,
  options: DevicesOptions,
): DevicesPanel => {
  const { describe, confirm } = options;

  const pairButton = button("Pair a device", phPlus);
  const popover = element("gw-popover");
  const pairing = element("gw-pairing");
  const table = element("gw-table");

  popover.setAttribute("heading", "Pair a device");
  popover.setAttribute("fit", "");
  pairing.instructionsLabel =
    "Scan this with the other device's camera, or open Kestrel there and type the code.";
  popover.append(pairing);

  const listAbout = describe("devices-list");

  container.replaceChildren(
    settingRow(describe("pair-device"), "pair-device", pairButton),
    marked(group(listAbout.label, listAbout.help, table), "devices-list"),
    popover,
  );

  const load = async () => {
    const devices = await call((api) => api.devices.list()).catch(() => []);

    table.rows = devices.map((device) => ({
      key: device.id,
      id: device.id,
      name: device.name,
      scope: device.scope ?? "full",
      kind: kindNames[device.kind],
      pairedAt: when(device.pairedAt),
      lastSeen: when(device.lastSeen),
    }));
    options.onCount(devices.length);
  };

  // Followed by id, so a device paired or removed slides the rest
  table.setAttribute("row-key", "key");
  table.emptyLabel = "No devices are paired yet.";
  table.columns = [
    {
      id: "name",
      header: "Device",
      wide: true,
      cell: (row) => {
        if (row.scope !== "pictures") return String(row.name);

        const name = element("gw-row");

        name.append(
          element("span", String(row.name)),
          element("gw-badge", "Can only see pictures"),
        );

        return name;
      },
    },
    { id: "kind", header: "Kind" },
    { id: "pairedAt", header: "Paired", sortable: false },
    { id: "lastSeen", header: "Last used", sortable: false },
    {
      id: "remove",
      header: "",
      sortable: false,
      cell: (row) => {
        const remove = element("gw-button", "Remove");

        remove.setAttribute("icon", phTrash);
        remove.setAttribute("size", "small");
        remove.setAttribute("appearance", "plain");
        remove.setAttribute("variant", "danger");
        remove.setAttribute("labels", "hide");
        remove.setAttribute("label", `Remove ${String(row.name)}`);
        remove.addEventListener("click", (event) =>
          confirm.ask(
            {
              heading: `Remove ${String(row.name)}?`,
              text: "It stops being able to use this server, and has to pair again.",
              label: "Remove",
              run: () => {
                void call((api) =>
                  api.devices.revoke({ params: { id: String(row.id) } }),
                ).then(load, load);
              },
            },
            anchorOf(event),
          ),
        );

        return remove;
      },
    },
  ];

  // Without a link, other devices can't reach this server yet, so the
  // code is typed on a browser that can, and Copy copies the code
  const make = async () => {
    const made = await call((api) => api.devices.code());

    pairing.instructionsLabel =
      made.link === undefined
        ? "Other devices can't reach this server yet: type the code on a browser that can."
        : "Scan this with the other device's camera, or open Kestrel there and type the code.";

    return made.link === undefined
      ? { code: made.code, expires: made.expires }
      : { code: made.code, expires: made.expires, link: made.link };
  };

  // A new code each time it opens: the first as `make` is given, which
  // waits for the first press so no code is made unasked; the list again
  // once it closes, in case the code paired a device
  pairButton.addEventListener("click", () => {
    if (popover.open) {
      popover.close();

      return;
    }

    popover.show(pairButton);

    if (pairing.make === undefined) pairing.make = make;
    else void pairing.refresh();
  });

  popover.addEventListener("close", () => void load());

  return { start: load };
};
