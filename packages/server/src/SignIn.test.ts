/**
 * The sign-in in front of a stand-in for the routes, asked over a socket so
 * each path arrives as written: no way of writing one gets past it.
 */
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { expect, test } from "bun:test";
import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import { request } from "node:http";
import { Devices, hashOf } from "./Devices.ts";
import { Identity } from "./Identity.ts";
import { signIn } from "./Server.ts";

const stored = JSON.stringify({
  devices: [
    {
      id: "before",
      name: "Phone",
      kind: "android",
      pairedAt: "2026-01-01T00:00:00.000Z",
      token: hashOf("full-token"),
    },
  ],
});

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
      const { address } = yield* HttpServer.HttpServer;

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

test("writing a path another way doesn't get past the sign-in", () =>
  withServer((port) =>
    Effect.gen(function* () {
      for (const path of ["/api/devices/", "/go2rtc/api/streams"]) {
        expect(yield* ask(port, "GET", path, "full-token")).toBe(200);
      }

      for (const path of [
        "/api/devices/",
        "//api/devices/",
        "/API/devices/",
        "/%61pi/devices/",
        "/GO2RTC/api/streams",
        "/%67o2rtc/api/streams",
        "//x/../api/devices/",
      ]) {
        expect([path, yield* ask(port, "GET", path)]).toEqual([path, 401]);
      }

      expect(yield* ask(port, "GET", "/api/health")).toBe(200);
    }),
  ).pipe(Effect.runPromise));
