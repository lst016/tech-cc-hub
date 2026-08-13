import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const pluginRoot = resolve(import.meta.dirname, "..");
const outputFile = resolve(pluginRoot, "dist/main.mjs");

await mkdir(dirname(outputFile), { recursive: true });
await build({
  entryPoints: [resolve(pluginRoot, "src/main.ts")],
  outfile: outputFile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
});
