/**
 * One logged-in control connection to a recorder: it sends heartbeats, matches
 * replies to requests by sequence number, and passes alarm reports on as a
 * stream. Downloads each open a second connection under the session's login.
 * The connection closes with the scope it was opened in.
 *
 * @module
 */
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket";
import type { LocalTime, RecordedDay } from "@timmo001/kestrel-core";
import {
  Array as Arr,
  Cause,
  Deferred,
  Duration,
  Effect,
  PubSub,
  Redacted,
  Schedule,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import * as Socket from "effect/socket/Socket";
import { encodeFrame, frameDecoder, type Frame } from "./Codec.ts";
import { recordingDecoder, type RecordedFrame } from "./Recorded.ts";
import {
  MessageType,
  Subtype,
  ackReasons,
  channelParamRequest,
  colourSave,
  downloadRequest,
  isRaysharpLogin,
  loginRequest,
  parseAlarm,
  parseColourPage,
  parseLogin,
  parseRecordedDays,
  parseRecordings,
  parseStatus,
  parseUserKey,
  playbackBusy,
  playRequest,
  recordQuery,
  timeParts,
  statusMinimumSize,
  type RecordedStream,
} from "./Messages.ts";
import type {
  AlarmEvent,
  ChannelColour,
  ChannelRecording,
  ColourChange,
  DeviceInfo,
  RecorderStatus,
} from "./Reports.ts";

/** The recorder turned the login down. */
export class LoginRefused extends Schema.TaggedError<LoginRefused>()(
  "LoginRefused",
  {
    ack: Schema.Number,
    reason: Schema.String,
  },
) {
  override get message() {
    return `The recorder refused the login: ${this.reason}`;
  }
}

/** Whatever answered isn't a Raysharp recorder. */
export class NotRaysharp extends Schema.TaggedError<NotRaysharp>()(
  "NotRaysharp",
  {},
) {
  override get message() {
    return "That address isn't a Raysharp recorder";
  }
}

/** The recorder sent something this client can't read. */
export class ProtocolError extends Schema.TaggedError<ProtocolError>()(
  "ProtocolError",
  {
    message: Schema.String,
  },
) {}

/** No reply came in time. */
export class RequestTimedOut extends Schema.TaggedError<RequestTimedOut>()(
  "RequestTimedOut",
  {
    type: Schema.Number,
    subtype: Schema.Number,
  },
) {
  override get message() {
    return `The recorder didn't answer message ${this.type}/${this.subtype}`;
  }
}

/** The connection couldn't open, or closed. */
export class ConnectionClosed extends Schema.TaggedError<ConnectionClosed>()(
  "ConnectionClosed",
  {
    message: Schema.String,
  },
) {}

/**
 * The recorder turned a playback down while another playback or download
 * runs; it lets go of one a few seconds after its connection closes.
 */
export class RecorderBusy extends Schema.TaggedError<RecorderBusy>()(
  "RecorderBusy",
  {},
) {
  override get message() {
    return "Another playback or download is running on the recorder";
  }
}

/**
 * The recorder turned a request down, such as a save it won't take from
 * this user.
 */
export class RequestRefused extends Schema.TaggedError<RequestRefused>()(
  "RequestRefused",
  {
    type: Schema.Number,
    subtype: Schema.Number,
    reason: Schema.String,
  },
) {
  override get message() {
    return `The recorder refused message ${this.type}/${this.subtype}: ${this.reason}`;
  }
}

export type SessionError =
  | LoginRefused
  | NotRaysharp
  | ProtocolError
  | RequestTimedOut
  | ConnectionClosed
  | RecorderBusy
  | RequestRefused;

/** A reply to a request. Some replies carry ack 1 and still hold good data, so the ack is left to the caller. */
export type Reply = Frame;

export interface SessionOptions {
  readonly username: Redacted.Redacted;
  readonly password: Redacted.Redacted;
  /** Ask the recorder to send alarm reports. */
  readonly alarms?: boolean | undefined;
  /** How long to wait for each reply, 20 seconds by default. */
  readonly timeout?: Duration.Input | undefined;
}

export interface Session {
  readonly device: DeviceInfo;
  /** Sends any message and waits for its reply. */
  readonly request: (
    type: number,
    subtype: number,
    body?: Uint8Array,
  ) => Effect.Effect<Reply, SessionError>;
  readonly status: Effect.Effect<RecorderStatus, SessionError>;
  /** Recordings on one channel (from 1) between two recorder times. */
  readonly recordings: (options: {
    readonly channel: number;
    readonly begin: LocalTime;
    readonly end: LocalTime;
  }) => Effect.Effect<Array<ChannelRecording>, SessionError>;
  /** Days with recordings on any of the channels (from 1) between two recorder times. */
  readonly recordedDays: (options: {
    readonly channels: ReadonlyArray<number>;
    readonly begin: LocalTime;
    readonly end: LocalTime;
  }) => Effect.Effect<Array<RecordedDay>, SessionError>;
  /**
   * One stretch of recording on a channel (from 1), as its frames, on a
   * connection of its own. It must lie inside one recorded file and end at
   * least a second before the file does; see `Messages.downloadRequest`. The
   * recorder sends from the first key frame in the second at `begin` to the
   * end of the key frame's group at `end`, faster than real time.
   */
  readonly download: (options: {
    readonly channel: number;
    readonly begin: LocalTime;
    readonly end: LocalTime;
    readonly stream?: RecordedStream | undefined;
  }) => Stream.Stream<RecordedFrame, SessionError>;
  /**
   * Key frames only, one per `every` seconds of recording, from `begin` to
   * `end` inside one recorded file, on a connection of its own: the
   * recorder's own fast forward. Firmware SRV7.1.0 sends every key frame of
   * the main stream, one a second, at about 58 times real time.
   */
  readonly keyFrames: (options: {
    readonly channel: number;
    readonly begin: LocalTime;
    readonly end: LocalTime;
    readonly every: number;
    readonly stream?: RecordedStream | undefined;
  }) => Stream.Stream<RecordedFrame, SessionError>;
  /** Alarm reports, when the session asked for them. Ends when the connection closes. */
  readonly alarms: Stream.Stream<AlarmEvent>;
  /** Some channels' colour (from 1), from the colour parameter page. */
  readonly colours: (
    channels: ReadonlyArray<number>,
  ) => Effect.Effect<Array<ChannelColour>, SessionError>;
  /**
   * Saves some of a channel's colour, or puts it back to its defaults, and
   * reads it again. Saves wait for each other, so none undoes another.
   */
  readonly saveColour: (
    channel: number,
    change: ColourChange | "defaults",
  ) => Effect.Effect<ChannelColour, SessionError>;
  /** Waits until the connection closes, failing with why. */
  readonly closed: Effect.Effect<never, SessionError>;
}

const heartbeatInterval = Duration.seconds(5);
const defaultTimeout = Duration.seconds(20);
const empty = new Uint8Array(0);

const closedBy = (error: Socket.SocketError) =>
  new ConnectionClosed({ message: error.message });

/**
 * Logs in over an open socket. `openAnother` opens another connection to the
 * same recorder, for downloads; without it, downloads fail.
 */
export const make = Effect.fnUntraced(function* (
  socket: Socket.Socket,
  options: SessionOptions,
  openAnother?: Effect.Effect<Socket.Socket>,
) {
  const timeout = options.timeout ?? defaultTimeout;

  const pull = yield* Socket.readerBytes(socket).pipe(
    Effect.mapError(closedBy),
  );

  const write = (yield* socket.writer).write;
  const alarms = yield* PubSub.sliding<AlarmEvent>(256);
  const closed = yield* Deferred.make<never, SessionError>();
  const pending = new Map<number, Deferred.Deferred<Frame, SessionError>>();
  let mode = 2;
  let sequence = 0;
  let open = true;

  const nextSequence = () => {
    sequence = (sequence + 1) >>> 0;

    return sequence;
  };

  const send = (
    number: number,
    type: number,
    subtype: number,
    body: Uint8Array,
  ) =>
    Effect.suspend(() =>
      write(encodeFrame({ mode, type, subtype, sequence: number, body })),
    ).pipe(Effect.mapError(closedBy));

  const request = (
    type: number,
    subtype: number,
    body: Uint8Array = empty,
  ): Effect.Effect<Reply, SessionError> =>
    Effect.gen(function* () {
      if (!open)
        return yield* new ConnectionClosed({
          message: "The connection is closed",
        });
      const reply = yield* Deferred.make<Frame, SessionError>();
      // Registered before sending, so a fast reply can't arrive first.
      const number = nextSequence();
      pending.set(number, reply);

      return yield* send(number, type, subtype, body).pipe(
        Effect.andThen(Deferred.await(reply)),
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () => Effect.fail(new RequestTimedOut({ type, subtype })),
        }),
        Effect.ensuring(Effect.sync(() => pending.delete(number))),
      );
    });

  const dispatch = (frame: Frame) => {
    if (frame.type === MessageType.alarmReport) {
      return PubSub.publishAll(
        alarms,
        parseAlarm(frame.subtype, frame.body),
      ).pipe(Effect.asVoid);
    }

    const waiting = pending.get(frame.sequence);

    return waiting === undefined
      ? Effect.void
      : Deferred.succeed(waiting, frame).pipe(Effect.asVoid);
  };

  const decode = frameDecoder();

  const readLoop = Effect.gen(function* () {
    for (;;) {
      const chunks = yield* pull.pipe(Effect.mapError(closedBy));

      for (const chunk of chunks) {
        const { frames, problem } = decode(chunk);

        for (const frame of frames) yield* dispatch(frame);

        if (problem !== undefined)
          return yield* new ProtocolError({ message: problem });
      }
    }
  });

  yield* readLoop.pipe(
    Effect.catch((error: SessionError) =>
      Effect.gen(function* () {
        open = false;

        for (const waiting of pending.values())
          yield* Deferred.fail(waiting, error);
        pending.clear();
        yield* PubSub.shutdown(alarms);
        yield* Deferred.fail(closed, error);
      }),
    ),
    Effect.forkScoped,
  );

  const credentials = loginRequest({
    username: Redacted.value(options.username),
    password: Redacted.value(options.password),
    alarms: options.alarms ?? false,
  });

  const login = yield* request(MessageType.login, 0, credentials).pipe(
    Effect.ensuring(Effect.sync(() => credentials.fill(0))),
  );

  if (login.ack !== 0) {
    return yield* new LoginRefused({
      ack: login.ack,
      reason: ackReasons.get(login.ack) ?? `ack ${login.ack}`,
    });
  }

  if (!isRaysharpLogin(login.body)) return yield* new NotRaysharp();
  mode = login.mode;
  const device = parseLogin(login.body);
  const userKey = parseUserKey(login.body);

  /**
   * Recorded frames from a request on a connection of its own: a download
   * or a playback. `requests` go out in order after it opens, and `more`, if
   * given, before each read, as a playback asks for data as it goes.
   */
  const recordedStream = (options: {
    readonly type: number;
    readonly requests: ReadonlyArray<{
      readonly type: number;
      readonly subtype: number;
      readonly body: Uint8Array;
    }>;
    readonly more?: { readonly type: number; readonly subtype: number };
  }): Stream.Stream<RecordedFrame, SessionError> =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (openAnother === undefined) {
          return yield* new ConnectionClosed({
            message: "This session can't open a connection for recordings",
          });
        }

        const connection = yield* openAnother;

        const pull = yield* Socket.readerBytes(connection).pipe(
          Effect.mapError(closedBy),
        );

        const writer = yield* connection.writer;
        let sent = 0;

        const sendOn = (type: number, subtype: number, body: Uint8Array) =>
          writer
            .write(encodeFrame({ mode, type, subtype, sequence: ++sent, body }))
            .pipe(Effect.mapError(closedBy));

        for (const message of options.requests) {
          yield* sendOn(message.type, message.subtype, message.body);
        }

        const decode = recordingDecoder();
        let ended = false;

        const next = Effect.gen(function* () {
          for (;;) {
            if (ended) return yield* Cause.done();

            if (options.more !== undefined) {
              yield* sendOn(options.more.type, options.more.subtype, empty);
            }

            const chunks = yield* pull.pipe(
              // A close is the end of what the recorder will send, even
              // without the end-of-file pack
              Effect.catchReason("SocketError", "SocketCloseError", () =>
                Effect.succeed([]),
              ),
              Effect.mapError(closedBy),
              Effect.timeoutOrElse({
                duration: timeout,
                orElse: () =>
                  Effect.fail(
                    new RequestTimedOut({ type: options.type, subtype: 0 }),
                  ),
              }),
            );

            if (chunks.length === 0) ended = true;

            const frames: Array<RecordedFrame> = [];

            for (const chunk of chunks) {
              const decoded = decode(chunk);

              frames.push(...decoded.frames);

              if (decoded.refused === playbackBusy) {
                return yield* new RecorderBusy();
              }

              if (decoded.problem !== undefined) {
                return yield* new ProtocolError({ message: decoded.problem });
              }

              if (decoded.ended) ended = true;
            }

            if (Arr.isArrayNonEmpty(frames)) return frames;
          }
        });

        return Stream.fromPull(Effect.succeed(next));
      }),
    );

  const download: Session["download"] = (search) =>
    recordedStream({
      type: MessageType.downloadRecordFile,
      requests: [
        {
          type: MessageType.downloadRecordFile,
          subtype: 0,
          body: downloadRequest({
            userKey,
            channel: search.channel,
            stream: search.stream ?? "main",
            begin: search.begin,
            end: search.end,
          }),
        },
      ],
    });

  // The play control's subtype is the step between key frames, in seconds:
  // with one set, the recorder sends key frames only. SRV7.1.0 ignores the
  // request's end and plays to the end of the file, so the stream stops
  // after the second at `end` itself
  const keyFrames: Session["keyFrames"] = (search) => {
    const t = timeParts(search.end);

    const until =
      (Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second) +
        1000) *
      1000;

    return recordedStream({
      type: MessageType.recordPlay,
      requests: [
        {
          type: MessageType.recordPlay,
          subtype: 0,
          body: playRequest({
            userKey,
            channel: search.channel,
            stream: search.stream ?? "main",
            begin: search.begin,
            end: search.end,
          }),
        },
        {
          type: MessageType.recordPlayControl,
          subtype: Math.max(1, Math.round(search.every)),
          body: empty,
        },
      ],
      more: {
        type: MessageType.recordPlayFeedback,
        subtype: Subtype.recordDataInsufficient,
      },
    }).pipe(Stream.takeWhile((frame) => frame.time < until));
  };

  yield* Effect.suspend(() =>
    send(nextSequence(), MessageType.heartbeat, 0, empty),
  ).pipe(
    Effect.ignore,
    Effect.repeat(Schedule.spaced(heartbeatInterval)),
    Effect.forkScoped,
  );

  if (options.alarms === true) {
    // The login flag should be enough; asking explicitly as well covers
    // firmware that wants the subscription message.
    yield* request(MessageType.alarmSubscribe, Subtype.alarmDesired);
  }

  /** A reply, or why the recorder turned its request down. */
  const accepted = (type: number, subtype: number, body: Uint8Array) =>
    request(type, subtype, body).pipe(
      Effect.flatMap((reply) =>
        reply.ack === 0
          ? Effect.succeed(reply)
          : Effect.fail(
              new RequestRefused({
                type,
                subtype,
                reason: ackReasons.get(reply.ack) ?? `ack ${reply.ack}`,
              }),
            ),
      ),
    );

  const colours: Session["colours"] = (channels) =>
    accepted(
      MessageType.queryParam,
      Subtype.colourParam,
      channelParamRequest(channels),
    ).pipe(Effect.map((reply) => parseColourPage(reply.body)));

  const colour = (channel: number) =>
    colours([channel]).pipe(
      Effect.flatMap((found) => {
        const entry = found.find((each) => each.channel === channel);

        return entry === undefined
          ? Effect.fail(
              new ProtocolError({
                message: `The colour page has no channel ${channel}`,
              }),
            )
          : Effect.succeed(entry);
      }),
    );

  const saving = yield* Semaphore.make(1);

  const saveColour: Session["saveColour"] = (channel, change) =>
    colour(channel).pipe(
      Effect.flatMap((current) =>
        accepted(
          MessageType.setParam,
          Subtype.colourParam,
          colourSave(current, change),
        ),
      ),
      Effect.andThen(colour(channel)),
      Semaphore.withPermit(saving),
    );

  return {
    device,
    request,
    status: Effect.gen(function* () {
      // Status replies carry ack 1 even when they're filled in.
      const reply = yield* request(MessageType.status, Subtype.statusOnly);

      if (reply.body.length < statusMinimumSize) {
        return yield* new ProtocolError({
          message: `Status reply too short (${reply.body.length} bytes)`,
        });
      }

      return parseStatus(reply.body, device.channels);
    }),
    recordings: (search) =>
      request(
        MessageType.queryRecord,
        Subtype.recordDetail,
        recordQuery({ kind: "detail", ...search }),
      ).pipe(
        Effect.map((reply) => parseRecordings(reply.body, search.channel)),
      ),
    recordedDays: (search) =>
      request(
        MessageType.queryRecord,
        Subtype.recordDayOutline,
        recordQuery({ kind: "outline", ...search }),
      ).pipe(Effect.map((reply) => parseRecordedDays(reply.body))),
    download,
    keyFrames,
    alarms: Stream.fromPubSub(alarms),
    colours,
    saveColour,
    closed: Deferred.await(closed),
  } satisfies Session;
});

/** Opens a TCP connection to a recorder's control port (9000 by default) and logs in. */
export const connect = (
  options: SessionOptions & {
    readonly host: string;
    readonly port?: number | undefined;
  },
) => {
  const open = NodeSocket.makeNet({
    host: options.host,
    port: options.port ?? 9000,
    openTimeout: Duration.seconds(10),
  });

  return Effect.flatMap(open, (socket) => make(socket, options, open));
};
