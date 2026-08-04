import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { ConnectorRuntimeSnapshot } from "../../../shared/connector-center-contract.js";

type SecureStorage = {
  isEncryptionAvailable?: () => boolean;
  encryptString?: (value: string) => Buffer;
  decryptString?: (value: Buffer) => string;
  getSelectedStorageBackend?: () => string;
};

export type EmbeddedConnectorRuntimeOptions = {
  userDataDir: string;
  resourcesPath: string;
  appPath: string;
  isPackaged: boolean;
  encryption?: SecureStorage;
  fetch?: typeof fetch;
  healthTimeoutMs?: number;
};

type RuntimeConfig = {
  version: 1;
  encryptedKey?: string;
};

const CONFIG_FILE = "embedded-openconnector.json";
const READY_TIMEOUT_MS = 30_000;

/** Owns the bundled OpenConnector process and keeps its bearer secret in the main process. */
export class EmbeddedConnectorRuntimeManager {
  private readonly options: EmbeddedConnectorRuntimeOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly configFile: string;
  private process: ChildProcessWithoutNullStreams | null = null;
  private baseUrl: string | null = null;
  private launchToken: string | null = null;
  private state: ConnectorRuntimeSnapshot["state"] = "stopped";
  private startedAt: number | null = null;
  private checkedAt: number | null = null;
  private error: string | null = null;
  private startPromise: Promise<ConnectorRuntimeSnapshot> | null = null;

  public constructor(options: EmbeddedConnectorRuntimeOptions) {
    this.options = options;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.configFile = join(options.userDataDir, CONFIG_FILE);
  }

  public getSnapshot(): ConnectorRuntimeSnapshot {
    return {
      state: this.state,
      baseUrl: this.baseUrl,
      pid: this.process?.pid ?? null,
      startedAt: this.startedAt,
      checkedAt: this.checkedAt,
      error: this.error,
    };
  }

  public async start(): Promise<ConnectorRuntimeSnapshot> {
    if (this.state === "ready" && this.process && !this.process.killed) return this.getSnapshot();
    if (this.startPromise) return await this.startPromise;
    this.startPromise = this.startInternal().finally(() => { this.startPromise = null; });
    return await this.startPromise;
  }

  public async stop(): Promise<void> {
    this.startPromise = null;
    const child = this.process;
    this.process = null;
    this.baseUrl = null;
    this.launchToken = null;
    this.state = "stopped";
    this.startedAt = null;
    this.checkedAt = null;
    if (!child || child.killed) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => { if (settled) return; settled = true; resolve(); };
      child.once("exit", finish);
      child.kill();
      setTimeout(() => { if (!settled) { child.kill("SIGKILL"); finish(); } }, 2_000).unref();
    });
  }

  public async restart(): Promise<ConnectorRuntimeSnapshot> {
    await this.stop();
    return await this.start();
  }

  public async request(pathname: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    if (!pathname.startsWith("/api/") && !pathname.startsWith("/v1/")) throw new Error("connector request path is not allowed");
    if (this.state !== "ready" || !this.baseUrl || !this.launchToken) {
      await this.start();
    }
    if (!this.baseUrl || !this.launchToken) throw new Error("embedded OpenConnector is not ready");
    const headers: Record<string, string> = { Authorization: `Bearer ${this.launchToken}` };
    let body: BodyInit | undefined;
    if (init.body !== undefined) {
      body = typeof init.body === "string" ? init.body : JSON.stringify(init.body);
      headers["content-type"] = "application/json";
    }
    return await this.fetchImpl(new URL(pathname, this.baseUrl), {
      method: init.method ?? "GET",
      headers,
      body,
      signal: init.signal,
    });
  }

  private async startInternal(): Promise<ConnectorRuntimeSnapshot> {
    this.state = "starting";
    this.error = null;
    const sourceRoot = this.resolveSourceRoot();
    if (!sourceRoot) {
      this.state = "error";
      this.error = "OpenConnector runtime files are not bundled. Run npm run prepare:openconnector.";
      return this.getSnapshot();
    }
    try {
      const port = await findFreePort();
      const token = randomUUID().replaceAll("-", "");
      const dataDir = join(this.options.userDataDir, "openconnector");
      await mkdir(dataDir, { recursive: true });
      const encryptionKey = await this.loadEncryptionKey();
      const entry = join(sourceRoot, "src", "server", "index.ts");
      const child = spawn(this.resolveNodeBinary(), [entry], {
        cwd: sourceRoot,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: process.versions.electron ? "1" : process.env.ELECTRON_RUN_AS_NODE,
          NODE_ENV: "production",
          HOST: "127.0.0.1",
          PORT: String(port),
          OOMOL_CONNECT_ORIGIN: `http://127.0.0.1:${port}`,
          OOMOL_CONNECT_DATA_DIR: dataDir,
          OOMOL_CONNECT_ADMIN_TOKEN: token,
          OOMOL_CONNECT_RUNTIME_TOKEN: token,
          OOMOL_CONNECT_ENCRYPTION_KEY: encryptionKey,
        },
        stdio: "pipe",
        windowsHide: true,
      });
      this.process = child;
      this.baseUrl = `http://127.0.0.1:${port}`;
      this.launchToken = token;
      this.startedAt = Date.now();
      child.stdout.on("data", (chunk) => { if (process.env.DEBUG_OPENCONNECTOR === "1") console.info(`[openconnector] ${String(chunk).trim()}`); });
      child.stderr.on("data", (chunk) => { if (process.env.DEBUG_OPENCONNECTOR === "1") console.warn(`[openconnector] ${String(chunk).trim()}`); });
      child.once("exit", (_code, signal) => {
        if (this.process === child) {
          this.process = null;
          this.state = "error";
          this.error = `OpenConnector exited${signal ? ` (${signal})` : ""}`;
        }
      });
      await this.waitForHealth(child);
      this.state = "ready";
      this.checkedAt = Date.now();
      return this.getSnapshot();
    } catch (error) {
      this.state = "error";
      this.error = error instanceof Error ? error.message : String(error);
      await this.stop();
      this.state = "error";
      return this.getSnapshot();
    }
  }

  private async waitForHealth(child: ChildProcessWithoutNullStreams): Promise<void> {
    const deadline = Date.now() + (this.options.healthTimeoutMs ?? READY_TIMEOUT_MS);
    let lastError = "health check failed";
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`OpenConnector exited before ready (code ${child.exitCode})`);
      try {
        const response = await this.fetchImpl(new URL("/health", this.baseUrl!), { signal: AbortSignal.timeout(800) });
        if (response.ok) {
          const body: unknown = await response.json();
          if (body && typeof body === "object" && (body as { ok?: unknown }).ok === true) return;
          if (body && typeof body === "object" && (body as { data?: { ok?: unknown } }).data?.ok === true) return;
        } else {
          lastError = `health returned HTTP ${response.status}`;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`OpenConnector did not become ready: ${lastError}`);
  }

  private resolveSourceRoot(): string | null {
    const candidates = [
      process.env.OPENCONNECTOR_SOURCE_DIR,
      this.options.isPackaged ? join(this.options.resourcesPath, "openconnector") : undefined,
      join(this.options.appPath, "external-repos", "open-connector"),
    ].filter((value): value is string => Boolean(value));
    return candidates.find((candidate) => existsSync(join(candidate, "src", "server", "index.ts"))) ?? null;
  }

  private resolveNodeBinary(): string {
    return process.env.OPENCONNECTOR_NODE_BINARY?.trim() || process.execPath;
  }

  private async loadEncryptionKey(): Promise<string> {
    if (this.options.isPackaged && this.options.encryption?.isEncryptionAvailable && !this.options.encryption.isEncryptionAvailable()) {
      throw new Error("系统安全存储不可用，无法启动内置 OpenConnector。");
    }
    if (this.options.isPackaged && process.platform === "linux" && ["basic_text", "unknown"].includes(this.options.encryption?.getSelectedStorageBackend?.() ?? "unknown")) {
      throw new Error("Linux 需要 GNOME Keyring 或 KWallet 才能启动内置 OpenConnector。");
    }
    const stored = await readFile(this.configFile, "utf8").then((value) => JSON.parse(value) as RuntimeConfig).catch(() => null);
    if (stored?.encryptedKey && this.options.encryption?.decryptString) {
      try { return this.options.encryption.decryptString(Buffer.from(stored.encryptedKey, "base64")); } catch { /* rotate below */ }
    }
    const key = randomBytes(32).toString("base64url");
    if (this.options.encryption?.isEncryptionAvailable?.() && this.options.encryption.encryptString) {
      await mkdir(dirname(this.configFile), { recursive: true });
      const encryptedKey = this.options.encryption.encryptString(key).toString("base64");
      await writeFile(this.configFile, `${JSON.stringify({ version: 1, encryptedKey } satisfies RuntimeConfig)}\n`, { mode: 0o600 });
    }
    return key;
  }
}

async function findFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!port) throw new Error("could not allocate a local connector port");
  return port;
}
