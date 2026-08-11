import { cpSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const sdkEntryRelativePath = path.join(
  "@modelcontextprotocol",
  "sdk",
  "dist",
  "esm",
  "client",
  "index.js",
);

function assertNonEmptyFile(filePath, label, projectRoot) {
  if (!existsSync(filePath)) {
    throw new Error(`${label} is missing: ${path.relative(projectRoot, filePath)}`);
  }
  if (statSync(filePath).size <= 0) {
    throw new Error(`${label} is empty: ${path.relative(projectRoot, filePath)}`);
  }
}

export function syncTaskBoardRuntimeDeps({ projectRoot, resourcesDir }) {
  const sourceDeps = path.join(projectRoot, "plugins", "task-board", "node_modules");
  const targetDeps = path.join(resourcesDir, "plugins", "task-board", "node_modules");

  if (!existsSync(sourceDeps)) {
    throw new Error(`task-board runtime dependencies are missing from source: ${path.relative(projectRoot, sourceDeps)}`);
  }

  mkdirSync(path.dirname(targetDeps), { recursive: true });
  rmSync(targetDeps, { recursive: true, force: true });
  cpSync(sourceDeps, targetDeps, { recursive: true });
  return targetDeps;
}

export function validateTaskBoardRuntime({ projectRoot, resourcesDir }) {
  const sdkEntry = path.join(resourcesDir, "plugins", "task-board", "node_modules", sdkEntryRelativePath);
  assertNonEmptyFile(sdkEntry, "task-board MCP SDK runtime", projectRoot);
  return sdkEntry;
}
