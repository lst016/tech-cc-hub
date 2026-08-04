import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourceRoot = resolve(process.env.OPENCONNECTOR_SOURCE_DIR || join(repoRoot, "external-repos", "open-connector"));
const outputRoot = resolve(process.env.OPENCONNECTOR_OUTPUT_DIR || join(repoRoot, "resources", "openconnector"));

if (!existsSync(join(sourceRoot, "src", "server", "index.ts"))) {
  throw new Error(`OpenConnector source not found at ${sourceRoot}. Clone oomol-lab/open-connector or set OPENCONNECTOR_SOURCE_DIR.`);
}

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (!Number.isInteger(nodeMajor) || nodeMajor < 22) {
  throw new Error(`OpenConnector requires Node.js 22+ (current ${process.versions.node}).`);
}

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const install = spawnSync(npmCommand, ["ci", "--omit=dev", "--ignore-scripts"], {
  cwd: sourceRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (install.status !== 0) throw new Error("OpenConnector dependency installation failed.");

const generated = spawnSync(process.execPath, [join(sourceRoot, "scripts", "ensure-generated.ts")], {
  cwd: sourceRoot,
  stdio: "inherit",
});
if (generated.status !== 0) throw new Error("OpenConnector catalog generation failed.");

await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });
for (const entry of ["src", "scripts", "catalog", "migrations", "package.json", "package-lock.json", "tsconfig.json"]) {
  const source = join(sourceRoot, entry);
  if (existsSync(source)) await cp(source, join(outputRoot, entry), { recursive: true, force: true, dereference: true });
}
if (existsSync(join(sourceRoot, "node_modules"))) {
  await cp(join(sourceRoot, "node_modules"), join(outputRoot, "node_modules"), { recursive: true, force: true, dereference: true });
} else {
  throw new Error("OpenConnector node_modules was not installed.");
}

const revision = (() => {
  const result = spawnSync("git", ["-C", sourceRoot, "rev-parse", "HEAD"], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "unknown";
})();
const packageJson = JSON.parse(await readFile(join(sourceRoot, "package.json"), "utf8"));
await writeFile(join(outputRoot, ".build-manifest.json"), `${JSON.stringify({
  upstream: "https://github.com/oomol-lab/open-connector",
  revision,
  version: packageJson.version,
  nodeMajor,
  generatedAt: new Date().toISOString(),
}, null, 2)}\n`);
console.log(`OpenConnector runtime prepared at ${outputRoot} (${revision})`);
