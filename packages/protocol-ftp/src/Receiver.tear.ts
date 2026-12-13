/**
 * Model test for the FTP receiver: two real control connections to a local
 * listener make commands split across chunks or pipelined, log in and out of
 * order, store files over passive connections (overlapping, with odd paths)
 * and drop mid-upload. Checks that every stored file sits under the root, is
 * whole when its client was told so, and that every command is answered.
 *
 * @module
 */
import { connect, type Socket as NetSocket } from "node:net";
import { Effect, Exit, Predicate, Redacted, Scope, Stream } from "effect";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { serve } from "./Receiver.ts";

interface Stored {
  readonly user: string;
  readonly path: string;
  readonly text: string;
}

interface Client {
  readonly socket: NetSocket;
  authed: boolean;
  chain: Promise<unknown>;
  readonly read: () => Promise<string>;
}

interface App {
  readonly port: number;
  readonly scope: Scope.Closeable;
  readonly stored: Array<Stored>;
  readonly clients: Array<Client | undefined>;
  readonly sockets: Array<NetSocket>;
}

type Act =
  | { op: "raw"; c: number; cmds: Array<string>; cut: number }
  | {
      op: "upload";
      c: number;
      name: string;
      mode: "full" | "abort" | "dropControl";
    }
  | { op: "drop"; c: number };

type Reply = {
  out?: Array<{ cmd: string; code: string; authed: boolean }>;
  authed?: boolean;
  code?: string;
  full?: boolean;
  dropped?: boolean;
};

const isReply = (value: unknown): value is Reply => Predicate.isObject(value);

const guard = <A>(promise: Promise<A>, what: string) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(`timeout: ${what}`)), 5000);
    }),
  ]);

const dial = async (app: App, port: number): Promise<Client> => {
  const socket = connect({ port, host: "127.0.0.1" });
  const lines: Array<string> = [];
  const waiting: Array<(line: string) => void> = [];
  let buffered = "";

  app.sockets.push(socket);
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    buffered += chunk.toString();

    for (;;) {
      const end = buffered.indexOf("\r\n");

      if (end === -1) break;

      const line = buffered.slice(0, end);

      buffered = buffered.slice(end + 2);

      const next = waiting.shift();

      if (next === undefined) lines.push(line);
      else next(line);
    }
  });

  const read = () =>
    guard(
      new Promise<string>((done) => {
        const line = lines.shift();

        if (line === undefined) waiting.push(done);
        else done(line);
      }),
      "reply",
    );

  const client: Client = {
    socket,
    authed: false,
    chain: Promise.resolve(),
    read,
  };

  await new Promise<void>((done) => socket.once("connect", () => done()));
  await read();

  return client;
};

const tick = () => new Promise<void>((done) => setImmediate(done));

const queued = <A>(client: Client, run: () => Promise<A>) => {
  const next = client.chain.then(run, run);

  client.chain = next.catch(() => undefined);

  return next;
};

const track = (client: Client, cmd: string, line: string) => {
  const verb = cmd.split(" ")[0]?.toUpperCase();

  if (verb === "USER") client.authed = false;

  if (verb === "PASS") client.authed = line.startsWith("230");
};

const stored = host<App, Act, Reply, ReadonlyArray<Stored>>({
  open: async () => {
    const scope = await Effect.runPromise(Scope.make());
    const rows: Array<Stored> = [];

    const receiver = await Effect.runPromise(
      serve({
        port: 0,
        host: "127.0.0.1",
        passive: { from: 47400, to: 47419 },
        check: (user, password) =>
          Effect.succeed(
            user === "camera" && Redacted.value(password) === "secret",
          ),
        receive: (upload) =>
          upload.data.pipe(
            Stream.decodeText(),
            Stream.mkString,
            Effect.map((text) => {
              rows.push({ user: upload.user, path: upload.path, text });
            }),
          ),
      }).pipe(Scope.provide(scope)),
    );

    const app: App = {
      port: receiver.port,
      scope,
      stored: rows,
      clients: [undefined, undefined],
      sockets: [],
    };

    return app;
  },
  act: async (app, a) => {
    if (a.op === "drop") {
      app.clients[a.c]?.socket.destroy();
      app.clients[a.c] = undefined;

      return { dropped: true };
    }

    let client = app.clients[a.c];

    if (client === undefined) {
      client = await dial(app, app.port);
      app.clients[a.c] = client;
    }

    const live = client;

    if (a.op === "raw") {
      return queued(live, async () => {
        if (live.socket.destroyed) return { out: [] };

        const text = `${a.cmds.join("\r\n")}\r\n`;
        const at = a.cut % text.length;

        live.socket.write(text.slice(0, at));
        await tick();
        live.socket.write(text.slice(at));

        const out: Array<{ cmd: string; code: string; authed: boolean }> = [];

        for (const cmd of a.cmds) {
          const authed = live.authed;
          const line = await live.read();

          track(live, cmd, line);
          out.push({ cmd, code: line.slice(0, 3), authed });
        }

        return { out };
      });
    }

    return queued(live, async () => {
      if (live.socket.destroyed)
        return { authed: false, code: "530", full: false };

      const authed = live.authed;
      const base = a.name.split("/").pop() ?? a.name;
      const body = `${base}|${"x".repeat(5000)}`;

      if (!authed) {
        live.socket.write(`STOR ${a.name}\r\n`);

        return { authed, code: (await live.read()).slice(0, 3), full: false };
      }

      live.socket.write("PASV\r\n");

      const pasv = await live.read();
      const n = (/\((.+)\)/.exec(pasv)?.[1] ?? "").split(",");

      if (!pasv.startsWith("227"))
        return { authed, code: pasv.slice(0, 3), full: false };

      const data = connect({
        port: Number(n[4]) * 256 + Number(n[5]),
        host: "127.0.0.1",
      });

      app.sockets.push(data);
      data.on("error", () => {});
      await new Promise<void>((done) => data.once("connect", () => done()));

      live.socket.write(`STOR ${a.name}\r\n`);

      const first = await live.read();

      if (!first.startsWith("150")) {
        data.destroy();

        return { authed, code: first.slice(0, 3), full: false };
      }

      if (a.mode === "full") {
        await new Promise<void>((done) => data.end(body, () => done()));

        return { authed, code: (await live.read()).slice(0, 3), full: true };
      }

      data.write(body.slice(0, 100));
      await tick();

      if (a.mode === "abort") {
        data.destroy();

        return { authed, code: (await live.read()).slice(0, 3), full: false };
      }

      live.socket.destroy();
      data.destroy();
      app.clients[a.c] = undefined;

      return { authed, code: "drop", full: false };
    });
  },
  observe: (app) => [...app.stored],
  close: async (app) => {
    for (const socket of app.sockets) socket.destroy();

    await Effect.runPromise(Scope.close(app.scope, Exit.void));
  },
});

const lines = [
  "NOOP",
  "USER camera",
  "PASS secret",
  "PASS bad",
  "PWD",
  "TYPE I",
  "CWD ..",
  "STOR early.mp4",
  "FEAT-NOT",
];

const names = ["a.mp4", "../../b.mp4", "/c/../d.mp4", "x/y/../../../e.mp4"];

export default test<Act, { complete: number }, { stored: typeof stored }>({
  id: "ftp-receiver",
  maxSteps: 14,
  concurrency: 2,
  hosts: { stored },
  state: () => ({ complete: 0 }),
  choices(): Array<Choice<Act>> {
    const out: Array<Choice<Act>> = [];

    for (const c of [0, 1]) {
      for (const cmd of lines) {
        out.push(choice<Act>({ op: "raw", c, cmds: [cmd], cut: 3 }));
      }

      out.push(
        choice<Act>({
          op: "raw",
          c,
          cmds: ["USER camera", "PASS secret"],
          cut: 7,
        }),
      );
      out.push(choice<Act>({ op: "raw", c, cmds: ["NOOP", "NOOP"], cut: 5 }));

      for (const name of names) {
        out.push(choice<Act>({ op: "upload", c, name, mode: "full" }, 3));
        out.push(choice<Act>({ op: "upload", c, name, mode: "abort" }));
        out.push(choice<Act>({ op: "upload", c, name, mode: "dropControl" }));
      }

      out.push(choice<Act>({ op: "drop", c }));
    }

    return out;
  },
  act(w, a) {
    w.hosts.stored.send(a);
  },
  reply(w, sent, value) {
    if (!isReply(value)) return;

    const r = value;

    for (const each of r.out ?? []) {
      if (each.cmd === "NOOP")
        assert(each.code === "200", "noop-answered", each.code);

      if (each.cmd === "PWD") {
        assert(
          each.code === (each.authed ? "257" : "530"),
          "pwd-needs-login",
          `${each.code} authed=${each.authed}`,
        );
      }

      if (each.cmd.startsWith("STOR")) {
        assert(
          each.code === "530" || each.authed,
          "stor-needs-login",
          each.code,
        );
      }
    }

    if (sent.action.op === "upload") {
      if (!r.authed)
        assert(r.code === "530", "upload-needs-login", String(r.code));

      if (r.full) {
        assert(r.code === "226", "full-upload-kept", String(r.code));
        w.state.complete += 1;
      }
    }
  },
  check(w) {
    const rows = w.snapshots.stored;

    for (const row of rows) {
      assert(
        row.path.startsWith("/") && !row.path.split("/").includes(".."),
        "path-under-root",
        row.path,
      );

      const base = row.text.split("|")[0] ?? "";

      if (row.text.includes("|")) {
        assert(
          row.path === `/${base}`,
          "path-resolved",
          `${row.path} vs ${base}`,
        );
      }

      assert(row.user === "camera", "user-recorded", row.user);
    }

    const whole = rows.filter(
      (row) => row.text.length === (row.text.split("|")[0] ?? "").length + 5001,
    );

    assert(
      whole.length >= w.state.complete,
      "whole-uploads-match-confirmed",
      `${whole.length} < ${w.state.complete}`,
    );
  },
});
