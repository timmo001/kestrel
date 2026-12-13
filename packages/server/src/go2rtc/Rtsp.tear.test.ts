/**
 * Property test: a request head's sequence number and Basic login are read
 * back whatever the header order, case and spacing, and whatever the
 * password holds.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { readHead } from "./Rtsp.ts";

const text = (chars: ReadonlyArray<string>, maxLength: number) =>
  gen
    .array(gen.constantFrom(...chars), { minLength: 0, maxLength })
    .map((each) => each.join(""));

const user = text("ab09-é日".split(""), 5);
const password = text("ab09:=é日 €".split(""), 6);

propTest(
  "a head's login and sequence number read back",
  property(
    user,
    password,
    gen.int({ min: 0, max: 99999 }),
    gen.constantFrom("Authorization", "authorization", "AUTHORIZATION"),
    gen.constantFrom("Basic", "basic", "BASIC"),
    gen.constantFrom(" ", "  ", "\t"),
    gen.bool(),
    gen.constantFrom("CSeq", "cseq"),
    (name, secret, cseq, header, scheme, gap, authFirst, cseqName) => {
      const token = Buffer.from(`${name}:${secret}`).toString("base64");
      const login = `${header}:${gap}${scheme}${gap}${token}${gap}`;
      const sequence = `${cseqName}: ${cseq}`;

      const head = [
        "DESCRIBE rtsp://127.0.0.1/cam RTSP/1.0",
        ...(authFirst ? [login, sequence] : [sequence, login]),
        "Accept: application/sdp",
      ].join("\r\n");

      expect(readHead(head)).toEqual({
        cseq: String(cseq),
        login: { user: name, password: secret },
      });
    },
  ),
);
