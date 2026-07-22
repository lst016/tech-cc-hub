import {
  BACKEND_DATASET_DISCOVERY_PATH,
  backendDatasetDiscoverySchema,
  type BackendDatasetDiscovery,
} from "../../../shared/backend-config.js";

const MAX_DISCOVERY_BYTES = 128 * 1024;
const DEFAULT_TIMEOUT_MS = 8_000;

export type FetchLike = typeof fetch;

function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (normalized === "localhost" || normalized === "127.0.0.1" || normalized === "[::1]" || normalized === "::1") return true;
  const parts = normalized.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return parts[0] === 10
    || (parts[0] === 172 && (parts[1] ?? 0) >= 16 && (parts[1] ?? 0) <= 31)
    || (parts[0] === 192 && parts[1] === 168);
}

export function normalizeTestBaseUrl(value: string): string {
  const raw = value.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("测试地址不是有效 URL。");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHostname(url.hostname))) {
    throw new Error("测试地址必须使用 HTTPS；本机或私网调试地址可使用 HTTP。");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("测试地址不能包含账号、密码、查询参数或片段。");
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/`;
  return url.toString();
}

export function buildDatasetDiscoveryUrl(testBaseUrl: string): string {
  return new URL(BACKEND_DATASET_DISCOVERY_PATH, normalizeTestBaseUrl(testBaseUrl)).toString();
}

async function readBoundedText(response: Response): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_DISCOVERY_BYTES) {
    throw new Error("数据集发现接口响应过大。");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_DISCOVERY_BYTES) throw new Error("数据集发现接口响应过大。");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function fetchBackendDatasetDiscovery(input: {
  projectId: string;
  testBaseUrl: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<{ testBaseUrl: string; discovery: BackendDatasetDiscovery }> {
  const testBaseUrl = normalizeTestBaseUrl(input.testBaseUrl);
  const discoveryUrl = buildDatasetDiscoveryUrl(testBaseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await (input.fetchImpl ?? fetch)(discoveryUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error("数据集发现接口不允许重定向。");
    }
    if (!response.ok) throw new Error(`数据集发现接口返回 HTTP ${response.status}。`);
    const source = await readBoundedText(response);
    let payload: unknown;
    try {
      payload = JSON.parse(source) as unknown;
    } catch {
      throw new Error("数据集发现接口没有返回有效 JSON。");
    }
    const discovery = backendDatasetDiscoverySchema.parse(payload);
    if (discovery.projectId !== input.projectId.trim()) {
      throw new Error(`测试地址属于项目 ${discovery.projectId}，与当前 Woo 项目不一致。`);
    }
    return { testBaseUrl, discovery };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new Error("数据集发现接口请求超时。");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
