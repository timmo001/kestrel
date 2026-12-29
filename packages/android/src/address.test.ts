import { expect, test } from "bun:test";
import { parsePairingLink } from "@timmo001/groundwork-pwa/pairing";
import { rootOf } from "./address.ts";

test.each([
  ["http://host/pair#pair=CODE", "http://host/"],
  ["http://host/pair/#pair=CODE", "http://host/"],
  ["https://example.com/sub/pair?pair=CODE", "https://example.com/sub/"],
  ["https://example.com/sub/pair/?pair=CODE", "https://example.com/sub/"],
  ["http://host/#pair=CODE", "http://host/"],
  ["https://example.com/sub/?pair=CODE", "https://example.com/sub/"],
  ["https://example.com/sub?pair=CODE", "https://example.com/sub/"],
  ["https://example.com/repair/?pair=CODE", "https://example.com/repair/"],
])("%s is Kestrel at %s", (text, address) => {
  const link = parsePairingLink(text);

  expect(link && rootOf(link)?.href).toBe(address);
});
