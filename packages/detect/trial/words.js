/**
 * Makes `src/parcel-words.json` for the parcel look (timmo001/kestrel#40):
 * SigLIP's text half reads each phrase once, and the scale and bias SigLIP
 * turns a cosine into a logit with are fitted from the full model's own
 * answers on one crop of a person. Plain JavaScript, as it needs
 * transformers.js, which Kestrel doesn't otherwise use: run it in a folder of
 * its own with `@huggingface/transformers` 4.3.2 installed.
 *
 *     bun words.js <a crop of a person.png> <parcel-words.json>
 */
import {
  AutoProcessor,
  AutoTokenizer,
  pipeline,
  RawImage,
  SiglipTextModel,
  SiglipVisionModel,
} from "@huggingface/transformers";
import { writeFileSync } from "node:fs";

const id = "Xenova/siglip-base-patch16-224";
const revision = "4649052661e53c7000355844105f8a1792088239";

// What the trial asked, and what Parcels.ts compares: the best of each side
const positive = [
  "a person carrying a cardboard box",
  "a person carrying a parcel",
  "a person holding a package",
];

const negative = [
  "a person with empty hands",
  "a person holding a phone",
  "a person walking",
];

const labels = [...positive, ...negative];

const [cropFile = "", outFile = ""] = process.argv.slice(2);

const normalise = (values) => {
  const length = Math.hypot(...Array.from(values));

  return Array.from(values, (value) => value / length);
};

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);

const tokenizer = await AutoTokenizer.from_pretrained(id, { revision });
const textModel = await SiglipTextModel.from_pretrained(id, { revision });

const texts = await textModel(
  tokenizer(labels, { padding: "max_length", truncation: true }),
);

const size = texts.pooler_output.dims[1];

const words = labels.map((_, i) =>
  normalise(texts.pooler_output.data.subarray(i * size, (i + 1) * size)),
);

// The full model's logit for each phrase is scale * cosine + bias exactly,
// so a straight line through them gives both
const processor = await AutoProcessor.from_pretrained(id, { revision });
const vision = await SiglipVisionModel.from_pretrained(id, { revision });
const image = await RawImage.read(cropFile);
const { pooler_output } = await vision(await processor(image));
const picture = normalise(pooler_output.data);
const cosines = words.map((word) => dot(word, picture));

const classifier = await pipeline("zero-shot-image-classification", id, {
  revision,
});

const answers = await classifier(image, labels, { hypothesis_template: "{}" });

const logits = labels.map((label) => {
  const p = answers.find((each) => each.label === label)?.score ?? 0.5;

  return Math.log(p / (1 - p));
});

const n = labels.length;
const meanX = cosines.reduce((s, v) => s + v, 0) / n;
const meanY = logits.reduce((s, v) => s + v, 0) / n;

const scale =
  cosines.reduce((s, x, i) => s + (x - meanX) * (logits[i] - meanY), 0) /
  cosines.reduce((s, x) => s + (x - meanX) ** 2, 0);

const bias = meanY - scale * meanX;

const residual = Math.max(
  ...cosines.map((x, i) => Math.abs(scale * x + bias - logits[i])),
);

console.log(JSON.stringify({ scale, bias, residual }));

const round = (value) => Math.round(value * 1e6) / 1e6;

writeFileSync(
  outFile,
  `${JSON.stringify({
    model: id,
    revision,
    scale: round(scale),
    bias: round(bias),
    positive: positive.map((text, i) => ({
      text,
      embedding: words[i].map(round),
    })),
    negative: negative.map((text, i) => ({
      text,
      embedding: words[positive.length + i].map(round),
    })),
  })}\n`,
);
