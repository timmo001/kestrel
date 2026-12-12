/**
 * Builds the address page into the Android app's assets: the script and its
 * CSS into `android/app/src/main/assets/web/`, with Kestrel's solved theme
 * and the theme boot script inlined so the theme applies before the first
 * paint, the logo beside it, and `mobile.config.ts` as JSON for the shell.
 * It also renders the logo as the F-Droid listing's icon. The theme and
 * logo are the web client's.
 */
import { copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { resolveConfig } from "@timmo001/groundwork-mobile";
import { themeBootScript } from "@timmo001/groundwork-tokens/page";
import { parseTheme, runtimeTheme } from "@timmo001/groundwork-tokens/runtime";
import sharp from "sharp";
import mobileConfig from "../mobile.config.ts";
import { themeSettings } from "./theme.ts";

const root = path.join(import.meta.dir, "..");
const web = path.join(root, "../web/src");
const assets = path.join(root, "android/app/src/main/assets");
const outDir = path.join(assets, "web");

await rm(outDir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [path.join(root, "src/index.ts")],
  outdir: outDir,
  target: "browser",
  minify: true,
  naming: { entry: "[name].[ext]", asset: "assets/[name]-[hash].[ext]" },
  // Groundwork's optional diagram library, which the page doesn't use
  external: ["mermaid"],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);

  process.exit(1);
}

// Kestrel's own theme, as the web client solves it
const parsed = parseTheme(
  await Bun.file(path.join(web, "kestrel.theme.json")).text(),
);

// A plain script, so the decode's failure is read as data, not with Effect
if ("failure" in parsed) {
  console.error(`kestrel.theme.json doesn't decode: ${String(parsed.failure)}`);

  process.exit(1);
}

const solved = runtimeTheme(parsed.success);

const html = await Bun.file(path.join(root, "src/index.html")).text();

await Bun.write(
  path.join(outDir, "index.html"),
  html.replace(
    "<!-- theme:boot -->",
    `<style id="kestrel-theme">${solved.css}</style>\n    <script>${themeBootScript(themeSettings)}</script>`,
  ),
);

await copyFile(path.join(web, "logo.svg"), path.join(outDir, "logo.svg"));

// The F-Droid listing's icon, which F-Droid can't read from the app's
// adaptive icon. The release copies the fdroid folder into the repository
// before `fdroid update`, which takes it from the app's localized metadata
const listing = path.join(root, "fdroid/metadata/dev.timmo.kestrel/en-US");

await mkdir(listing, { recursive: true });

await sharp(path.join(web, "logo.svg"), { density: 384 })
  .resize(512, 512)
  .png()
  .toFile(path.join(listing, "icon.png"));

await mkdir(path.join(assets, "groundwork"), { recursive: true });

await Bun.write(
  path.join(assets, "groundwork/mobile.config.json"),
  JSON.stringify(resolveConfig(mobileConfig)),
);

console.log(`Built the page into ${path.relative(process.cwd(), outDir)}/`);
