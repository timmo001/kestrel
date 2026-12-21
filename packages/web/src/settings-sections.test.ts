/**
 * Checks the Settings search: every setting is found by its own label,
 * whatever the case, and a result holds every word searched; the catalogue
 * has no setting twice and puts each in a section; and the searches people
 * make land in the section that holds the setting.
 *
 * @module
 */
import { expect, test } from "bun:test";
import {
  find,
  sectionIds,
  sections,
  settingsOf,
  type SettingsScope,
} from "./settings-sections.ts";

const scope: SettingsScope = {
  address: undefined,
  installable: false,
  sources: [
    {
      key: "reolink",
      id: "reolink",
      name: "Garden hub",
      kindName: "Reolink",
      fields: [
        { key: "host", label: "Address", hint: "The hub's address" },
        { key: "password", label: "Password", hint: null },
      ],
      cameraList: false,
      saved: true,
      uploads: true,
    },
    {
      key: "new-1",
      id: "stream",
      name: "",
      kindName: "Streams",
      fields: [],
      cameraList: true,
      saved: false,
      uploads: false,
    },
  ],
  cameras: [
    {
      id: "reolink/1",
      name: "Drive",
      source: "Garden hub",
      live: true,
      detecting: true,
    },
    {
      id: "reolink/2",
      name: "Shed",
      source: "Garden hub",
      live: false,
      detecting: false,
    },
  ],
  notifications: { alerts: true, sounds: true, test: true, cameras: [] },
};

const all = settingsOf(scope);

const sectionOf = (query: string) =>
  find(query, all).map((setting) => setting.section);

test("every setting is in a known section, once", () => {
  expect(new Set(all.map((setting) => setting.id)).size).toBe(all.length);
  expect(all.every((setting) => sectionIds.includes(setting.section))).toBe(
    true,
  );
  expect(Object.keys(sections)).toEqual([...sectionIds]);
});

test("a setting is found by its own label in any case", () => {
  for (const setting of all) {
    for (const query of [
      setting.label.toLowerCase(),
      setting.label.toUpperCase(),
    ]) {
      expect(find(query, all).map((found) => found.id)).toContain(setting.id);
    }
  }
});

test("a result holds every word searched, and nothing is repeated", () => {
  for (const query of ["disk share", "zone", "garden name", "keep days"]) {
    const found = find(query, all);

    expect(new Set(found.map((setting) => setting.id)).size).toBe(found.length);

    for (const setting of found) {
      const text =
        `${setting.label} ${setting.help} ${setting.subName ?? ""}`.toLowerCase();

      for (const word of query.split(" ")) expect(text).toContain(word);
    }
  }
});

test("a search of nothing finds nothing", () => {
  expect(find("", all)).toEqual([]);
  expect(find("   ", all)).toEqual([]);
});

test("the searches people make land in the section that holds the setting", () => {
  expect(find("disk share", all)[0]).toMatchObject({
    id: "disk-share",
    section: "recording",
  });
  expect(sectionOf("passphrase")).toEqual(["backups"]);
  expect(find("sounds", all)[0]).toMatchObject({
    id: "sounds",
    section: "notifications",
  });
  expect(find("pair", all)[0]?.section).toBe("devices");
  expect(sectionOf("zone")).toContain("detection");
});

test("a setting of a source or camera says which to pick", () => {
  expect(find("send clips", all)[0]).toMatchObject({
    id: "source:reolink:uploads",
    section: "sources",
    sub: "reolink",
  });
  expect(
    find("zones", all).find((setting) => setting.sub === "reolink/1"),
  ).toMatchObject({
    id: "detection:reolink/1:areas",
  });
  // A source or camera is found by its own name, for each of its settings
  expect(
    find("garden hub", all).filter((setting) => setting.sub === "reolink"),
  ).not.toEqual([]);
});

test("a camera without live video has no detection, and detection off shows no more than its switch", () => {
  const ids = all.map((setting) => setting.id);

  expect(ids).toContain("detection:reolink/1");
  expect(ids).not.toContain("detection:reolink/2");

  const off = settingsOf({
    ...scope,
    cameras: scope.cameras.map((camera) => ({ ...camera, detecting: false })),
  }).map((setting) => setting.id);

  expect(off).toContain("detection:reolink/1");
  expect(off).not.toContain("detection:reolink/1:areas");
});

test("a new source has an id to type, a saved one doesn't", () => {
  const ids = all.map((setting) => setting.id);

  expect(ids).toContain("source:new-1:id");
  expect(ids).not.toContain("source:reolink:id");
  expect(ids).not.toContain("source:new-1:uploads");
});

test("the app's address and the install offer show only where they apply", () => {
  expect(all.map((setting) => setting.id)).not.toContain("app-address");
  expect(all.map((setting) => setting.id)).not.toContain("install");

  const app = settingsOf({
    ...scope,
    address: "http://kestrel.local:8080",
    installable: true,
  });

  expect(find("address", app).map((setting) => setting.id)).toContain(
    "app-address",
  );
  expect(find("install", app)[0]).toMatchObject({
    id: "install",
    section: "about",
  });
});
