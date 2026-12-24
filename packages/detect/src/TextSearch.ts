/**
 * The detector run as search's text half (`--mode text`): words on stdin,
 * their embedding on stdout. A process of its own, started by a search and
 * stopped by the server once none has come for a while, so SigLIP's text
 * model isn't held in memory.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

import type { NodeAddon } from "openvino-node";

import type {
  EmbeddedMessage,
  ReadyMessage,
  WordsRequest,
} from "./Protocol.ts";
import { length, tokenizer } from "./Tokenizer.ts";

const send = (message: ReadyMessage | EmbeddedMessage) => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

/** Answers the server until it closes stdin. */
export const textSearch = async (files: {
  readonly runtime: string;
  readonly model: string;
  readonly tokenizer: string;
}) => {
  process.title = "kestrel-search";

  const load: (file: string) => NodeAddon = createRequire(import.meta.url);
  const ov = load(resolve(files.runtime, "ov_node_addon.node"));
  const core = new ov.Core();
  const dims = [1, length];

  const tokenize = tokenizer(
    JSON.parse(readFileSync(files.tokenizer, "utf8")).model.vocab,
  );

  const model = await core.readModel(files.model);

  model.reshape(`[${dims.join(",")}]`);

  const request = (
    await core.compileModel(model, "CPU", { PERFORMANCE_HINT: "LATENCY" })
  ).createInferRequest();

  send({ type: "ready", device: "CPU" });

  const answer = async ({ id, words }: WordsRequest) => {
    try {
      const result = await request.inferAsync([
        new ov.Tensor(ov.element.i64, dims, tokenize(words)),
      ]);

      // Its pooled embedding, the one output of one row, whatever it's named
      const output = Object.values(result)
        .find((each) => each.getShape().length === 2)
        ?.getData();

      send({
        type: "embedded",
        id,
        embedding:
          output instanceof Float32Array
            ? Buffer.from(output.slice().buffer).toString("base64")
            : null,
        message: null,
      });
    } catch (error) {
      send({ type: "embedded", id, embedding: null, message: String(error) });
    }
  };

  /** The last answer, as the one request can't take two at once. */
  let answered: Promise<void> = Promise.resolve();

  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim() === "") continue;

    // From the server alone, which writes it from the same types
    const message: WordsRequest = JSON.parse(line);

    answered = answered.then(() => answer(message));
  }
};
