/**
 * SigLIP's tokenizer, a SentencePiece unigram one read from its
 * `tokenizer.json`, so search needs no tokenizer library.
 */

/** How many ids SigLIP's text half takes. */
export const length = 64;

/** `</s>`, which ends the words and fills the rest. */
const end = 1;

const unknown = 2;

/** What an unmatched character costs, so it's only taken when nothing fits. */
const unknownScore = -100;

/** The ids of some words, from the vocabulary of `[piece, score]` by id. */
export const tokenizer = (
  vocabulary: ReadonlyArray<readonly [piece: string, score: number]>,
) => {
  const pieces = new Map<string, { id: number; score: number }>();
  let longest = 0;

  vocabulary.forEach(([piece, score], id) => {
    pieces.set(piece, { id, score });
    longest = Math.max(longest, piece.length);
  });

  /** The likeliest way to cut the text into pieces. */
  const segment = (text: string) => {
    // The best cut ending at each place: its score, last id and where that began
    const best: Array<{ score: number; id: number; from: number } | undefined> =
      [{ score: 0, id: unknown, from: 0 }];

    const offer = (from: number, to: number, id: number, score: number) => {
      const total = (best[from]?.score ?? 0) + score;
      const was = best[to];

      if (was === undefined || total > was.score) {
        best[to] = { score: total, id, from };
      }
    };

    for (let from = 0; from < text.length; from++) {
      if (best[from] === undefined) continue;

      let matched = false;

      for (
        let to = from + 1;
        to <= Math.min(text.length, from + longest);
        to++
      ) {
        const piece = pieces.get(text.slice(from, to));

        if (piece === undefined) continue;

        matched = true;
        offer(from, to, piece.id, piece.score);
      }

      if (!matched) {
        const step = (text.codePointAt(from) ?? 0) > 0xffff ? 2 : 1;

        offer(from, from + step, unknown, unknownScore);
      }
    }

    const ids: Array<number> = [];

    for (let at = text.length; at > 0; at = best[at]?.from ?? 0) {
      ids.push(best[at]?.id ?? unknown);
    }

    // Unknown characters in a row count once
    return ids
      .reverse()
      .filter((id, index) => id !== unknown || ids[index - 1] !== unknown);
  };

  return (words: string) => {
    const plain = words
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

    const ids = plain === "" ? [] : segment(`▁${plain.replaceAll(" ", "▁")}`);

    return BigInt64Array.from({ length }, (_, index) =>
      BigInt(index < length - 1 ? (ids[index] ?? end) : end),
    );
  };
};
