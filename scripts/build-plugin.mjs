import { access } from "node:fs/promises";
import { resolve } from "node:path";

const requestedPlugin = process.argv[2] ?? "backend-dataset";
if (!/^[a-z0-9-]+$/i.test(requestedPlugin)) {
  throw new Error("Plugin package name must be a single directory name.");
}

const scriptPath = resolve("plugins", requestedPlugin, "scripts", "build.mjs");
try {
  await access(scriptPath);
} catch {
  throw new Error(`Plugin build script not found: ${scriptPath}`);
}

await import(new URL(`file://${scriptPath}`).href);
