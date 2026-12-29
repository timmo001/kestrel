/**
 * The part of MQTT 3.1.1 a printer's own broker needs: logging in,
 * subscribing to one topic, messages both ways and keeping the connection
 * alive. Everything is sent at most once (QoS 0).
 *
 * @module
 */

/** Packet types, as the first byte's high half. */
export const packetType = {
  connect: 1,
  connectAnswer: 2,
  publish: 3,
  publishAnswer: 4,
  subscribe: 8,
  subscribeAnswer: 9,
  ping: 12,
  pingAnswer: 13,
  disconnect: 14,
} as const;

/** A packet bigger than this means the connection is out of step. */
const largestPacket = 1024 ** 2;

const encoder = new TextEncoder();

// MQTT keeps a leading byte order mark as part of the text
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export interface Packet {
  readonly type: number;
  /** The first byte's low half, which says how a message was sent. */
  readonly flags: number;
  readonly body: Uint8Array;
}

/** A length in 7-bit groups, lowest first, with the high bit on all but the last. */
const lengthBytes = (length: number) => {
  const bytes: Array<number> = [];
  let rest = length;

  do {
    bytes.push((rest % 128) + (rest >= 128 ? 128 : 0));
    rest = Math.floor(rest / 128);
  } while (rest > 0);

  return bytes;
};

export const encodePacket = ({ type, flags, body }: Packet) => {
  const length = lengthBytes(body.length);
  const packet = new Uint8Array(1 + length.length + body.length);

  packet[0] = type * 16 + flags;
  packet.set(length, 1);
  packet.set(body, 1 + length.length);

  return packet;
};

/** Text after its length in two bytes. */
const text = (value: string) => {
  const bytes = encoder.encode(value);

  return [bytes.length >> 8, bytes.length & 0xff, ...bytes];
};

/** The login, with a clean session. It holds the password, so clear it once it's sent. */
export const connectPacket = (options: {
  readonly client: string;
  readonly user: string;
  readonly password: string;
  /** How many seconds apart the client promises to send something. */
  readonly keepAlive: number;
}) =>
  encodePacket({
    type: packetType.connect,
    flags: 0,
    body: Uint8Array.from([
      ...text("MQTT"),
      // Version 3.1.1, then a username, a password and a clean session
      4,
      0b1100_0010,
      options.keepAlive >> 8,
      options.keepAlive & 0xff,
      ...text(options.client),
      ...text(options.user),
      ...text(options.password),
    ]),
  });

export const subscribePacket = (id: number, topic: string) =>
  encodePacket({
    type: packetType.subscribe,
    // The standard fixes these flags for a subscribe
    flags: 0b0010,
    body: Uint8Array.from([id >> 8, id & 0xff, ...text(topic), 0]),
  });

export const publishPacket = (topic: string, message: string) =>
  encodePacket({
    type: packetType.publish,
    flags: 0,
    body: Uint8Array.from([...text(topic), ...encoder.encode(message)]),
  });

const empty = new Uint8Array(0);

export const pingPacket = () =>
  encodePacket({ type: packetType.ping, flags: 0, body: empty });

export const disconnectPacket = () =>
  encodePacket({ type: packetType.disconnect, flags: 0, body: empty });

export interface Message {
  readonly topic: string;
  readonly message: string;
  /** The answer it's owed, for one sent at least once (QoS 1). */
  readonly answer: Uint8Array | null;
}

/** The message in a publish packet, or `null` for one cut short. */
export const readMessage = ({ flags, body }: Packet): Message | null => {
  const qos = (flags >> 1) & 0b11;
  const topicEnd = 2 + (body[0] ?? 0) * 256 + (body[1] ?? 0);
  const start = topicEnd + (qos > 0 ? 2 : 0);

  if (body.length < Math.max(start, 2)) return null;

  return {
    topic: decoder.decode(body.subarray(2, topicEnd)),
    message: decoder.decode(body.subarray(start)),
    answer:
      qos === 1
        ? encodePacket({
            type: packetType.publishAnswer,
            flags: 0,
            body: body.slice(topicEnd, start),
          })
        : null,
  };
};

export interface Packets {
  readonly packets: ReadonlyArray<Packet>;
  /** Why the connection can't be read any further, such as a length out of step. */
  readonly problem: string | null;
}

/** The length after a packet's first byte and where its body starts; `null` until it's all there. */
const readLength = (buffer: Uint8Array) => {
  let length = 0;

  for (let at = 1; at <= 4; at++) {
    const byte = buffer[at];

    if (byte === undefined) return null;

    length += (byte & 0x7f) * 128 ** (at - 1);

    if (byte < 128) return { length, start: at + 1 };
  }

  return { length: Infinity, start: 5 };
};

/** Reads whole packets out of the connection's bytes, however they're split as they arrive. */
export const packetReader = () => {
  let buffer = new Uint8Array(0);

  return (chunk: Uint8Array): Packets => {
    const joined = new Uint8Array(buffer.length + chunk.length);

    joined.set(buffer);
    joined.set(chunk, buffer.length);
    buffer = joined;

    const packets: Array<Packet> = [];

    for (;;) {
      const first = buffer[0];
      const size = readLength(buffer);

      if (first === undefined || size === null) break;

      if (size.length > largestPacket) {
        return { packets, problem: "sent a message too long to be one" };
      }

      const end = size.start + size.length;

      if (buffer.length < end) break;

      packets.push({
        type: first >> 4,
        flags: first & 0x0f,
        body: buffer.slice(size.start, end),
      });

      buffer = buffer.slice(end);
    }

    return { packets, problem: null };
  };
};
