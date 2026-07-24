import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

mkdirSync(userDataDir, { recursive: true });
mkdirSync(sessionDataDir, { recursive: true });
mkdirSync(sharedApiConfigDir, { recursive: true });

const sharedLocalState = path.join(sharedApiConfigDir, "Local State");
const isolatedLocalState = path.join(sessionDataDir, "Local State");
if (process.platform === "win32" && existsSync(sharedLocalState)) {
  copyFileSync(sharedLocalState, isolatedLocalState);
}

const env = {
  ...process.env,
  NODE_ENV: "development",
  TECH_CC_HUB_ISOLATED_DEV: "1",
  TECH_CC_HUB_USER_DATA_DIR: userDataDir,
  TECH_CC_HUB_DEV_SESSION_DATA_DIR: sessionDataDir,
  TECH_CC_HUB_SHARED_API_CONFIG_DIR: sharedApiConfigDir,
  TECH_CC_HUB_DEV_PORT: String(ports.renderer),
  TECH_CC_HUB_DEV_BACKEND_BRIDGE_PORT: String(ports.bridge),
  TECH_CC_HUB_CODEX_PROXY_PORT: String(ports.codexProxy),
  TECH_CC_HUB_ANTHROPIC_COMPAT_PROXY_PORT: String(ports.anthropicProxy),
};

console.log(`[dev:isolated] instance: ${instanceName}`);
console.log(`[dev:isolated] user data: ${userDataDir}`);
console.log(`[dev:isolated] shared AI config: ${sharedApiConfigDir}`);
if (process.platform === "win32" && existsSync(sharedLocalState)) {
  console.log(`[dev:isolated] shared safeStorage key: ${sharedLocalState}`);
}
console.log(`[dev:isolated] renderer: http://localhost:${ports.renderer}`);
console.log(`[dev:isolated] backend bridge: http://127.0.0.1:${ports.bridge}`);
console.log(`[dev:isolated] proxy ports: ${ports.codexProxy}, ${ports.anthropicProxy}`);

const child = spawn(process.execPath, [path.join(scriptDir, "dev.mjs")], {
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
