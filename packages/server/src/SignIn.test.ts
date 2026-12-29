/**
 * The sign-in in front of a stand-in for the routes, asked over a socket so
 * each path arrives as written: what a device that can only see pictures may
 * ask for, and that no way of writing a path gets past it.
 */
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { expect, test } from "bun:test";
import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import { request } from "node:http";
import { Devices, hashOf } from "./Devices.ts";
import { Identity } from "./Identity.ts";
import { signIn } from "./Server.ts";

/** Devices as `devices.json` kept them: one from before scopes, one that only sees pictures. */
const stored = JSON.stringify({
  devices: [
    {
      id: "before",
      name: "Phone",
      kind: "android",
      pairedAt: "2026-01-01T00:00:00.000Z",
      token: hashOf("full-token"),
    },
    {
      id: "widget",
      name: "Widget",
      kind: "android",
      pairedAt: "2026-01-01T00:00:00.000Z",
      scope: "pictures",
      token: hashOf("pictures-token"),
    },
  ],
});

/** A method, a path and the status it answers. */
type Answer = [method: string, path: string, status: number];

const ask = (port: number, method: string, path: string, token?: string) =>
  Effect.promise(
    () =>
      new Promise<number>((resolve, reject) => {
        request(
          {
            host: "127.0.0.1",
            port,
            method,
            path,
            headers:
              token === undefined ? {} : { authorization: `Bearer ${token}` },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          },
        )
          .on("error", reject)
          .end();
      }),
  );

const withServer = <A, E>(use: (port: number) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const state = yield* fs.makeTempDirectoryScoped();

    yield* fs.writeFileString(`${state}/devices.json`, stored);

    const devices = Devices.layer.pipe(
      Layer.provide(Identity.layer({ hostname: "127.0.0.1", port: 7380 })),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ KESTREL_STATE: state }),
        ),
      ),
    );

    const server = HttpRouter.serve(
      HttpRouter.add("*", "/*", HttpServerResponse.empty({ status: 200 })),
      {
        middleware: signIn({ trustLoopback: false }),
        disableListenLog: true,
        disableLogger: true,
      },
    ).pipe(Layer.provide(devices));

    return yield* Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address;

      return yield* use("port" in address ? address.port : 0);
    }).pipe(
      Effect.provide(
        server.pipe(
          Layer.provideMerge(
            BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

test("a device that can only see pictures reads cameras and pictures, and nothing else", () =>
  withServer((port) =>
    Effect.gen(function* () {
      const expected: Array<Answer> = [
        ["GET", "/api/cameras", 200],
        ["HEAD", "/api/cameras", 200],
        ["GET", "/api/cameras/swann/3/frame?width=480", 200],
        ["GET", "/api/cameras/reolink-hub/1/still", 200],
        ["POST", "/api/cameras", 403],
        ["GET", "/api/cameras/swann/3/video", 403],
        ["GET", "/api/cameras/swann/3/recordings", 403],
        ["POST", "/api/cameras/swann/3/ptz", 403],
        ["GET", "/api/cameras/printer/camera/light", 403],
        ["POST", "/api/cameras/printer/camera/light", 403],
        ["GET", "/api/cameras/printer/camera/status", 403],
        ["GET", "/api/sources", 403],
        ["GET", "/api/sources/settings", 403],
        ["PUT", "/api/sources/settings", 403],
        ["GET", "/api/attention", 403],
        ["GET", "/api/backups", 403],
        ["POST", "/api/devices/code", 403],
        ["GET", "/api/devices/", 403],
        ["DELETE", "/api/devices/before", 403],
        ["GET", "/api/alerts/pictures/abc", 403],
        // Search by description and what it keeps are for full access alone
        ["GET", "/api/events/search?q=a+red+car", 403],
        ["GET", "/api/events/pictures/abc", 403],
        ["GET", "/go2rtc/api/ws", 403],
        ["GET", "/go2rtc/api/ws?src=reolink-hub_1_sub_small", 403],
        ["GET", "/go2rtc/api/streams", 403],
        ["GET", "/go2rtc", 403],
        ["GET", "/push/", 403],
        ["POST", "/push/subscriptions", 403],
        // Written another way
        ["GET", "/api/cameras/", 403],
        ["GET", "//api/cameras", 403],
        ["GET", "/api//cameras", 403],
        ["GET", "//api/devices/", 403],
        ["GET", "/API/devices/", 403],
        ["GET", "/%61pi/devices/", 403],
        ["GET", "/%67o2rtc/api/streams", 403],
        ["GET", "/api/cameras%2F..%2Fdevices", 403],
        ["GET", "/api/cameras/swann/3%2Fvideo/frame", 403],
        ["GET", "/api/cameras;/api/devices/", 403],
        // Bun reads `..` out before anything sees the path
        ["GET", "/api/cameras/../devices/", 403],
        ["GET", "/go2rtc/%2e%2e/api/devices/", 403],
      ];

      const answered = yield* Effect.forEach(expected, ([method, path]) =>
        ask(port, method, path, "pictures-token").pipe(
          Effect.map((status): Answer => [method, path, status]),
        ),
      );

      expect(answered).toEqual(expected);
    }),
  ).pipe(Effect.runPromise));

test("a device from before scopes keeps full access, and no token gets none", () =>
  withServer((port) =>
    Effect.gen(function* () {
      for (const path of ["/api/devices/", "/go2rtc/api/streams"]) {
        expect(yield* ask(port, "GET", path, "full-token")).toBe(200);
      }

      for (const method of ["GET", "POST"]) {
        const light = "/api/cameras/printer/camera/light";

        expect(yield* ask(port, method, light, "full-token")).toBe(200);
        expect(yield* ask(port, method, light)).toBe(401);
      }

      for (const path of [
        "/api/devices/",
        "//api/devices/",
        "/API/devices/",
        "/%61pi/devices/",
        "/GO2RTC/api/streams",
        "/%67o2rtc/api/streams",
        "//x/../api/devices/",
        "/go2rtc",
        "/go2rtc?src=x",
        "/go2rtc;/api/streams",
        "/go2rtc%3B/api/streams",
      ]) {
        expect([path, yield* ask(port, "GET", path)]).toEqual([path, 401]);
      }

      expect(yield* ask(port, "GET", "/api/health")).toBe(200);
    }),
  ).pipe(Effect.runPromise));
