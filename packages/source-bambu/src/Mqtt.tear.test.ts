/**
 * Property test: MQTT packets and the messages in them read back as they
 * were sent, however the connection's bytes are split.
 *
 * @module
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import {
  packetReader,
  pingPacket,
  publishPacket,
  readMessage,
  type Packet,
} from "./Mqtt.ts";

/** A message, or `null` for a ping between them; long enough for lengths of one, two and three bytes. */
const sent = gen.option(
  gen.record({
    topic: gen.string({ maxLength: 12 }),
    text: gen.string({ maxLength: 12 }),
    repeat: gen.constantFrom(1, 12, 2000),
  }),
);

/** Reads bytes in pieces of these sizes, then the rest in big ones. */
const readAll = (bytes: Uint8Array, sizes: ReadonlyArray<number>) => {
  const read = packetReader();
  const packets: Array<Packet> = [];
  let at = 0;
  let index = 0;

  while (at < bytes.length) {
    const size = sizes[index++] ?? 5000;
    const out = read(bytes.subarray(at, at + size));

    expect(out.problem).toBeNull();
    packets.push(...out.packets);
    at += size;
  }

  return packets.map((packet) => {
    const message = packet.body.length === 0 ? null : readMessage(packet);

    return message && { topic: message.topic, message: message.message };
  });
};

propTest(
  "mqtt messages read back in any chunking",
  property(
    gen.array(sent, { minLength: 0, maxLength: 4 }),
    gen.array(gen.constantFrom(1, 2, 3, 7, 500), {
      minLength: 0,
      maxLength: 40,
    }),
    (messages, sizes) => {
      const wanted = messages.map(
        (each) =>
          each && { topic: each.topic, message: each.text.repeat(each.repeat) },
      );

      const bytes = Buffer.concat(
        wanted.map((each) =>
          each === null
            ? pingPacket()
            : publishPacket(each.topic, each.message),
        ),
      );

      expect(readAll(bytes, sizes)).toEqual(wanted);
    },
  ),
);
