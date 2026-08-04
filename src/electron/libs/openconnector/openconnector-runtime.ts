import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { dirname, join } from "path";

// Source: https://github.com/oomol-lab/wanta (Apache-2.0),
// electron/link-runtime/node.ts. Adapted for the Claude Agent SDK runtime.

export type OpenConnectorStatus =
  | { kind: "unknown" }
  | { kind: "online"; checkedAt: number }
  | { kind: "offline"; checkedAt: number }
  | { kind: "unauthorized"; checkedAt: number }
  | { kind: "incompatible"; checkedAt: number };

export type OpenConnectorTestResult =
  | { kind: "online" }
  | { kind: "offline"; reason: "tls" | "timeout" | "unreachable" }
  | { kind: "unauthorized" }
  | { kind: "incompatible"; reason: "not-openconnector" | "unsupported-response" };

export type OpenConnectorSummary = {
  baseUrl: string;
  consoleUrl: string;
  tokenConfigured: boolean;
};

export type OpenConnectorRuntime = OpenConnectorSummary & {
  runtimeToken?: string;
};

export type OpenConnectorAppSummary = {
  accountLabel?: string;
  authType: string;
  connectionName: string;
  displayName: string;
  isDefault: boolean;
  service: string;
  status: "active" | "disconnected";
};

type PersistedOpenConnector = {
  version: 1;
  baseUrl: string;
  consoleUrl: string;
  encryptedRuntimeToken?: string;
};

type StoredRuntimeCredential = {
  version: 1;
  origin: string;
  token: string;
};

type CredentialEncryption = {
  decryptString(encrypted: Buffer): string;
  encryptString(plainText: string): Buffer;
  getSelectedStorageBackend?(): string;
  isEncryptionAvailable(): boolean;
};

type OpenConnectorRuntimeOptions = {
  dir: string;
  encryption: CredentialEncryption;
  fetch?: typeof fetch;
  platform?: NodeJS.Platform;
  healthTimeoutMs?: number;
};

const CONFIG_FILE_NAME = "openconnector-runtime.json";
const DEFAULT_HEALTH_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;

export class OpenConnectorRuntimeManager {
  private readonly file: string;
  private readonly encryption: CredentialEncryption;
  private readonly fetch: typeof fetch;
  private readonly platform: NodeJS.Platform;
  private readonly healthTimeoutMs: number;

  public constructor(options: OpenConnectorRuntimeOptions) {
    this.file = join(options.dir, CONFIG_FILE_NAME);
    this.encryption = options.encryption;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.platform = options.platform ?? process.platform;
    this.healthTimeoutMs = options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  }

  public async getSummary(): Promise<OpenConnectorSummary | null> {
    const persisted = await this.read();
    if (!persisted) return null;
    return {
      baseUrl: persisted.baseUrl,
      consoleUrl: persisted.consoleUrl,
      tokenConfigured: Boolean(persisted.encryptedRuntimeToken),
    };
  }

  public async getRuntime(): Promise<OpenConnectorRuntime | null> {
    const persisted = await this.read();
    if (!persisted) return null;
    const credential = this.readCredential(persisted);
    if (!credential.available) return null;
    return {
      baseUrl: persisted.baseUrl,
      consoleUrl: persisted.consoleUrl,
      tokenConfigured: Boolean(persisted.encryptedRuntimeToken),
      ...(credential.token ? { runtimeToken: credential.token } : {}),
    };
  }

  public async getStatus(): Promise<OpenConnectorStatus> {
    const runtime = await this.getRuntime();
    if (!runtime) return { kind: "unknown" };
    const result = await this.test({ baseUrl: runtime.baseUrl, runtimeToken: runtime.runtimeToken });
    const checkedAt = Date.now();
    switch (result.kind) {
      case "online": return { kind: "online", checkedAt };
      case "offline": return { kind: "offline", checkedAt };
      case "unauthorized": return { kind: "unauthorized", checkedAt };
      case "incompatible": return { kind: "incompatible", checkedAt };
    }
  }

  public async save(input: { baseUrl: string; consoleUrl?: string; runtimeToken?: string }): Promise<OpenConnectorSummary> {
    const baseUrl = normalizeOriginUrl(input.baseUrl, "OpenConnector API 地址");
    const consoleUrl = normalizeOriginUrl(input.consoleUrl ?? baseUrl, "OpenConnector Console 地址");
    const token = normalizeNewToken(input.runtimeToken);
    const existing = await this.read();
    if (existing?.encryptedRuntimeToken && existing.baseUrl !== baseUrl && token === undefined) {
      throw new Error("更换 OpenConnector API 地址时，请输入新的运行令牌或先清除已保存令牌。");
    }
    const encryptedRuntimeToken = token === undefined
      ? existing?.encryptedRuntimeToken
      : this.encryptCredential({ version: 1, origin: baseUrl, token });
    await this.write({
      version: 1,
      baseUrl,
      consoleUrl,
      ...(encryptedRuntimeToken ? { encryptedRuntimeToken } : {}),
    });
    return (await this.getSummary())!;
  }

  public async listApps(): Promise<OpenConnectorAppSummary[]> {
    const runtime = await this.getRuntime();
    if (!runtime) return [];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.healthTimeoutMs);
    try {
      const response = await this.request(runtime.baseUrl, "/v1/apps", runtime.runtimeToken, controller.signal);
      if (!response) throw new Error("OpenConnector 应用列表重定向到了其他地址。");
      if (response.status === 401) throw new Error("OpenConnector 应用列表请求未获授权。");
      if (!response.ok) throw new Error(`OpenConnector 应用列表请求失败：HTTP ${response.status}。`);
      const body: unknown = await response.json();
      if (!isRecord(body) || body.success !== true || !Array.isArray(body.data)) {
        throw new Error("OpenConnector 应用列表返回了不兼容的数据。");
      }
      return body.data.map(normalizeApp);
    } finally {
      clearTimeout(timeout);
    }
  }

  public async test(input: { baseUrl: string; runtimeToken?: string }): Promise<OpenConnectorTestResult> {
    const baseUrl = normalizeOriginUrl(input.baseUrl, "OpenConnector API 地址");
    const runtimeToken = normalizeNewToken(input.runtimeToken);
    const saved = await this.read();
    const token = runtimeToken ?? (saved?.baseUrl === baseUrl ? this.readCredential(saved).token : undefined);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.healthTimeoutMs);
    try {
      const response = await this.request(baseUrl, "/v1/health", token, controller.signal);
      if (!response || !response.ok) return response?.status === 401
        ? { kind: "unauthorized" }
        : { kind: "incompatible", reason: "not-openconnector" };
      const body: unknown = await response.json();
      if (!isRecord(body) || !isRecord(body.data)) return { kind: "incompatible", reason: "unsupported-response" };
      return body.data.ok === true && body.data.runtime === "oomol-connect"
        ? { kind: "online" }
        : { kind: "incompatible", reason: "not-openconnector" };
    } catch (error) {
      if (controller.signal.aborted) return { kind: "offline", reason: "timeout" };
      return { kind: "offline", reason: isTlsError(error) ? "tls" : "unreachable" };
    } finally {
      clearTimeout(timeout);
    }
  }

  public async clearToken(): Promise<OpenConnectorSummary | null> {
    const persisted = await this.read();
    if (!persisted?.encryptedRuntimeToken) return this.getSummary();
    const { encryptedRuntimeToken: _removed, ...config } = persisted;
    await this.write(config);
    return this.getSummary();
  }

  public async remove(): Promise<void> {
    await unlink(this.file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }

  private readCredential(config: PersistedOpenConnector): { available: boolean; token?: string } {
    if (!config.encryptedRuntimeToken) return { available: true };
    try {
      this.assertSecureStorageAvailable();
      const credential = parseCredential(this.encryption.decryptString(Buffer.from(config.encryptedRuntimeToken, "base64")));
      return credential.origin === config.baseUrl ? { available: true, token: credential.token } : { available: false };
    } catch {
      return { available: false };
    }
  }

  private encryptCredential(credential: StoredRuntimeCredential): string {
    this.assertSecureStorageAvailable();
    return this.encryption.encryptString(JSON.stringify(credential)).toString("base64");
  }

  private assertSecureStorageAvailable(): void {
    if (!this.encryption.isEncryptionAvailable()) throw new Error("系统安全存储不可用，请解锁系统钥匙串后重试。");
    const backend = this.encryption.getSelectedStorageBackend?.();
    if (this.platform === "linux" && (backend === "basic_text" || backend === "unknown")) {
      throw new Error("Linux 需要 GNOME Keyring 或 KWallet；已禁止明文令牌存储。");
    }
  }

  private async request(baseUrl: string, pathname: string, token: string | undefined, signal: AbortSignal): Promise<Response | null> {
    let url = new URL(pathname, baseUrl);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const response = await this.fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        redirect: "manual",
        signal,
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      const location = response.headers.get("location");
      if (!location || redirects === MAX_REDIRECTS) return null;
      const redirected = new URL(location, url);
      if (redirected.origin !== url.origin) return null;
      url = redirected;
    }
    return null;
  }

  private async read(): Promise<PersistedOpenConnector | null> {
    try {
      const value: unknown = JSON.parse(await readFile(this.file, "utf8"));
      return parsePersisted(value);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  private async write(config: PersistedOpenConnector): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  }
}

function normalizeOriginUrl(input: string, label: string): string {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error(`${label}必须是有效 URL。`); }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin === "null") throw new Error(`${label}必须使用 HTTP 或 HTTPS。`);
  if (url.username || url.password || url.pathname !== "/") throw new Error(`${label}只能填写 origin，不能包含凭据或路径。`);
  return url.origin;
}

function normalizeNewToken(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const token = value.trim();
  if (!token) throw new Error("运行令牌不能为空；如需移除令牌请使用清除操作。");
  return token;
}

function parsePersisted(value: unknown): PersistedOpenConnector {
  if (!isRecord(value) || value.version !== 1 || typeof value.baseUrl !== "string" || typeof value.consoleUrl !== "string") {
    throw new Error("OpenConnector 配置格式不受支持。");
  }
  if (value.encryptedRuntimeToken !== undefined && typeof value.encryptedRuntimeToken !== "string") {
    throw new Error("OpenConnector 配置格式不受支持。");
  }
  return {
    version: 1,
    baseUrl: normalizeOriginUrl(value.baseUrl, "保存的 OpenConnector API 地址"),
    consoleUrl: normalizeOriginUrl(value.consoleUrl, "保存的 OpenConnector Console 地址"),
    ...(value.encryptedRuntimeToken ? { encryptedRuntimeToken: value.encryptedRuntimeToken } : {}),
  };
}

function normalizeApp(value: unknown): OpenConnectorAppSummary {
  if (
    !isRecord(value)
    || typeof value.service !== "string"
    || typeof value.alias !== "string"
    || typeof value.authType !== "string"
    || typeof value.displayName !== "string"
    || typeof value.isDefault !== "boolean"
    || (value.status !== "active" && value.status !== "disconnected")
  ) {
    throw new Error("OpenConnector 应用列表包含不兼容的项目。");
  }
  return {
    authType: value.authType,
    connectionName: value.alias,
    displayName: value.displayName,
    isDefault: value.isDefault,
    service: value.service,
    status: value.status,
    ...(typeof value.accountLabel === "string" && value.accountLabel ? { accountLabel: value.accountLabel } : {}),
  };
}

function parseCredential(value: string): StoredRuntimeCredential {
  const parsed: unknown = JSON.parse(value);
  if (!isRecord(parsed) || parsed.version !== 1 || typeof parsed.origin !== "string" || typeof parsed.token !== "string" || !parsed.token) {
    throw new Error("OpenConnector 令牌格式不受支持。");
  }
  return { version: 1, origin: normalizeOriginUrl(parsed.origin, "运行令牌 origin"), token: parsed.token };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTlsError(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = isRecord(cause) && typeof cause.code === "string" ? cause.code : "";
  return code.includes("CERT") || code.includes("SSL") || code.includes("TLS");
}
