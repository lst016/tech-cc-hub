import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  remapSnapshotWorkspacePaths,
  resolveProductionUserDataDir,
  snapshotProductionUserData,
} from "./dev-production-snapshot.mjs";
import {
  createDevChildEnvironment,
  resolveHostNodeExecutable,
  shouldRefreshProductionSnapshot,
  shouldRemapSnapshotWorkspacePaths,
} from "./dev-runtime.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

function readPort(name, fallback) {
  const value = Number.parseInt(process.env[name]?.trim() ?? "", 10);
  if (!Number.isInteger(value) || value <= 0 || value > 65_535) return fallback;
  return value;
}

function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", (error) => {
      reject(new Error(`Isolated dev port ${port} is unavailable: ${error.message}`));
    });
    server.listen(port, "127.0.0.1", () => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });
}

function readSharedWooRuntimeEnv(directory) {
  const configPath = path.join(directory, "agent-runtime.json");
  if (!existsSync(configPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));
    const configured = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      && parsed.env && typeof parsed.env === "object" && !Array.isArray(parsed.env)
      ? parsed.env
      : {};
    return Object.fromEntries([
      "WOO_BASE_URL",
      "WOO_CLIENT_ID",
      "WOO_METADATA_PROJECT_ID",
      "WOO_METADATA_CLIENT_SECRET",
    ].flatMap((key) => {
      const value = typeof configured[key] === "string" ? configured[key].trim() : "";
      return value ? [[key, value]] : [];
    }));
  } catch (error) {
    console.warn(`[dev:isolated] failed to read shared Woo runtime config: ${error instanceof Error ? error.message : String(error)}`);
    return {};
  }
}

const instanceName = process.env.TECH_CC_HUB_DEV_INSTANCE?.trim() || "backend-config";
const runtimeRoot = path.resolve(
  process.env.TECH_CC_HUB_DEV_RUNTIME_DIR?.trim()
    || path.join(process.env.APPDATA || tmpdir(), `tech-cc-hub-dev-${instanceName}`),
);
const userDataDir = path.join(runtimeRoot, "user-data");
const sessionDataDir = path.join(runtimeRoot, "session-data");
const sharedApiConfigDir = path.resolve(
  process.env.TECH_CC_HUB_SHARED_API_CONFIG_DIR?.trim()
    || path.join(process.env.APPDATA || tmpdir(), "tech-cc-hub"),
);
const productionUserDataDir = resolveProductionUserDataDir();
// Production profiles can contain a large or actively written SQLite database.
// Keep normal development startup responsive; request a fresh snapshot explicitly.
const shouldRefreshSnapshot = shouldRefreshProductionSnapshot();
// 原生 SQLite 模块不可用时，允许复用已有快照而不触发数据库路径修复。
const shouldRemapWorkspacePaths = shouldRemapSnapshotWorkspacePaths(
  shouldRefreshSnapshot,
);
const ports = {
  renderer: readPort("TECH_CC_HUB_DEV_PORT", 4183),
  bridge: readPort("TECH_CC_HUB_DEV_BACKEND_BRIDGE_PORT", 4327),
  codexProxy: readPort("TECH_CC_HUB_CODEX_PROXY_PORT", 14660),
  anthropicProxy: readPort("TECH_CC_HUB_ANTHROPIC_COMPAT_PROXY_PORT", 14662),
};

try {
  await Promise.all(Object.values(ports).map(assertPortAvailable));
} catch (error) {
  console.error(`[dev:isolated] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

mkdirSync(sessionDataDir, { recursive: true });
mkdirSync(sharedApiConfigDir, { recursive: true });

const snapshot = shouldRefreshSnapshot
  ? await snapshotProductionUserData({
      sourceDir: productionUserDataDir,
      destinationDir: userDataDir,
    })
  : null;
if (!snapshot) mkdirSync(userDataDir, { recursive: true });
if (!snapshot && shouldRemapWorkspacePaths) {
  remapSnapshotWorkspacePaths({
    snapshotDir: userDataDir,
    sourceDir: productionUserDataDir,
    destinationDir: userDataDir,
  });
}

const sharedLocalState = path.join(sharedApiConfigDir, "Local State");
const isolatedLocalState = path.join(sessionDataDir, "Local State");
const sharedWooRuntimeEnv = readSharedWooRuntimeEnv(sharedApiConfigDir);
if (process.platform === "win32" && existsSync(sharedLocalState)) {
  copyFileSync(sharedLocalState, isolatedLocalState);
}

const env = createDevChildEnvironment({
  ...sharedWooRuntimeEnv,
  ...process.env,
}, {
  NODE_ENV: "development",
  TECH_CC_HUB_ISOLATED_DEV: "1",
  TECH_CC_HUB_USER_DATA_DIR: userDataDir,
  TECH_CC_HUB_DEV_SESSION_DATA_DIR: sessionDataDir,
  TECH_CC_HUB_SHARED_API_CONFIG_DIR: sharedApiConfigDir,
  TECH_CC_HUB_SHARED_WOO_AUTH_DIR: sharedApiConfigDir,
  TECH_CC_HUB_DEV_PORT: String(ports.renderer),
  TECH_CC_HUB_DEV_BACKEND_BRIDGE_PORT: String(ports.bridge),
  TECH_CC_HUB_CODEX_PROXY_PORT: String(ports.codexProxy),
  TECH_CC_HUB_ANTHROPIC_COMPAT_PROXY_PORT: String(ports.anthropicProxy),
});

console.log(`[dev:isolated] instance: ${instanceName}`);
console.log(`[dev:isolated] user data: ${userDataDir}`);
console.log(
  snapshot
    ? snapshot.sourceExists
      ? `[dev:isolated] production-data snapshot: ${productionUserDataDir} (${snapshot.databaseCount} SQLite databases)`
      : `[dev:isolated] production-data snapshot skipped: source not found at ${productionUserDataDir}`
    : `[dev:isolated] reusing existing production-data snapshot: ${userDataDir}`,
);
console.log(`[dev:isolated] shared AI config: ${sharedApiConfigDir}`);
console.log(`[dev:isolated] shared Woo account: ${sharedApiConfigDir}`);
console.log(`[dev:isolated] shared Woo runtime keys: ${Object.keys(sharedWooRuntimeEnv).join(", ") || "defaults"}`);
if (process.platform === "win32" && existsSync(sharedLocalState)) {
  console.log(`[dev:isolated] shared safeStorage key: ${sharedLocalState}`);
}
console.log(`[dev:isolated] renderer: http://localhost:${ports.renderer}`);
console.log(`[dev:isolated] backend bridge: http://127.0.0.1:${ports.bridge}`);
console.log(`[dev:isolated] proxy ports: ${ports.codexProxy}, ${ports.anthropicProxy}`);

const child = spawn(resolveHostNodeExecutable(), [path.join(scriptDir, "dev.mjs")], {
  cwd: repoRoot,
  env,
  stdio: "inherit",
  windowsHide: true,
});

const forwardSignal = (signal) => {
  if (!child.killed) child.kill(signal);
};

process.on("SIGINT", () => forwardSignal("SIGINT"));
process.on("SIGTERM", () => forwardSignal("SIGTERM"));

child.on("error", (error) => {
  console.error("[dev:isolated] failed to start:", error);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
