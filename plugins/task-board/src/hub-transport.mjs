const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function readBridgeConfig() {
  const url = process.env.TECH_CC_HUB_BRIDGE_URL?.trim();
  const token = process.env.TECH_CC_HUB_BRIDGE_TOKEN?.trim();
  const sessionId = process.env.TECH_CC_HUB_SESSION_ID?.trim();
  if (!url || !token || !sessionId) return null;

  let bridgeUrl;
  try {
    bridgeUrl = new URL(url);
  } catch {
    return null;
  }
  if (bridgeUrl.protocol !== "http:" || !LOOPBACK_HOSTS.has(bridgeUrl.hostname)) return null;
  return { bridgeUrl, token, sessionId };
}

export function hasTechCcHubTransport() {
  return Boolean(readBridgeConfig());
}

async function bridgeFetch(pathname, { method = "GET", body } = {}) {
  const config = readBridgeConfig();
  if (!config) throw new Error("Tech CC Hub task-board transport is not configured.");
  const endpoint = new URL(pathname, config.bridgeUrl);
  const response = await fetch(endpoint, {
    method,
    headers: {
      authorization: `Bearer ${config.token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(typeof result.error === "string" ? result.error : `Hub bridge HTTP ${response.status}`);
    error.statusCode = response.status;
    throw error;
  }
  return result;
}

export async function getTechCcHubSessionSnapshot() {
  const config = readBridgeConfig();
  if (!config) return null;
  const result = await bridgeFetch("/v1/session/snapshot");
  const session = result.session;
  if (!session || session.id !== config.sessionId) return null;
  return session;
}

export async function getWooCredentialsFromHub() {
  const result = await bridgeFetch("/v1/host/woo-credentials");
  return result.authed && result.credentials ? result.credentials : null;
}

export async function getFeishuMcpConfigFromHub() {
  const result = await bridgeFetch("/v1/host/feishu-mcp-config");
  return result.configured && result.config ? result.config : null;
}

export async function selectDirectoryFromHub() {
  const result = await bridgeFetch("/v1/host/select-directory", { method: "POST", body: {} });
  return typeof result.path === "string" && result.path.trim() ? result.path.trim() : null;
}

export async function exportHostProjectBindings() {
  try {
    const result = await bridgeFetch("/v1/host/project-bindings");
    return Array.isArray(result.bindings) ? result.bindings : [];
  } catch {
    return [];
  }
}

export async function startSessionFromHub({ title, prompt, cwd }) {
  const config = readBridgeConfig();
  if (!config) throw new Error("Tech CC Hub task-board transport is not configured.");
  return await bridgeFetch("/v1/session/start", {
    method: "POST",
    body: {
      title,
      prompt,
      ...(cwd ? { cwd } : {}),
      source: { pluginId: "task-board", action: "execute-task" },
    },
  });
}

export function getBoundSessionId() {
  return readBridgeConfig()?.sessionId ?? null;
}
