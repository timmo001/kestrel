/**
 * What needs you, gathered from every source, which works out its own: the
 * one status source the CLI and the page read. `Alerts` sends each alert
 * among them to the devices that want them.
 *
 * @module
 */
import type { Attention as AttentionItem } from "@timmo001/kestrel-core";
import { Context, Effect, Layer } from "effect";
import { Sources } from "./Sources.ts";

export class Attention extends Context.Service<
  Attention,
  { readonly list: Effect.Effect<Array<AttentionItem>> }
>()("@timmo001/kestrel-server/Attention") {
  static readonly layer = Layer.effect(
    Attention,
    Effect.gen(function* () {
      const sources = yield* Sources;

      const list = sources.all.pipe(
        Effect.flatMap((all) =>
          Effect.forEach(all, (source) => source.attention),
        ),
        Effect.map((lists) => lists.flat()),
      );

      return Attention.of({ list });
    }),
  );
}
