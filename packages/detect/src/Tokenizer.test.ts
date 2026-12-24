/** Search's words are cut as the whole vocabulary would cut them. */
import { expect, test } from "bun:test";

import fixture from "./tokenizer-pieces.json";
import { length, tokenizer } from "./Tokenizer.ts";

const vocabulary: Array<[string, number]> = [];

for (const { id, piece, score } of fixture.pieces) {
  vocabulary[id] = [piece, score];
}

const tokenize = tokenizer(vocabulary);

test.each(fixture.phrases)("$words has its ids, then the end", (phrase) => {
  const found = [...tokenize(phrase.words)].map(Number);

  expect(found).toEqual([
    ...phrase.ids.slice(0, -1),
    ...Array.from({ length: length - phrase.ids.length + 1 }, () => 1),
  ]);
});

test("words past what the model takes are cut, keeping the end", () => {
  const found = tokenize("a red car ".repeat(100));

  expect(found.length).toBe(length);
  expect(found.at(-1)).toBe(1n);
});
