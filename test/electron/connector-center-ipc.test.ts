import assert from "node:assert/strict";
import test from "node:test";

import { registerConnectorCenterIpc } from "../../src/electron/libs/connector-center/connector-center-ipc.js";

test("connector center IPC unwraps runtime envelopes and keeps requests local", async () => {
  const handlers = new Map<string, (...args: never[]) => Promise<unknown> | unknown>();
  const requests: Array<{ path: string; init?: { method?: string; body?: unknown } }> = [];
  const runtime = {
    getSnapshot: () => ({ state: "ready" as const, baseUrl: "http://127.0.0.1:1234", pid: 1, startedAt: 1, checkedAt: 2, error: null }),
    request: async (path: string, init?: { method?: string; body?: unknown }) => {
      requests.push({ path, init });
      if (path === "/v1/providers") return new Response(JSON.stringify({ success: true, data: [{ service: "github" }] }), { status: 200 });
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    },
  };
  registerConnectorCenterIpc((channel, handler) => { handlers.set(String(channel), handler); }, runtime);

  const providers = await (handlers.get("connector-center:list-providers") as unknown as (...args: unknown[]) => Promise<unknown>)();
  assert.deepEqual(providers, { success: true, status: 200, data: [{ service: "github" }] });
  const invalid = await (handlers.get("connector-center:request") as unknown as (...args: unknown[]) => Promise<unknown>)({}, { path: "https://example.com" });
  assert.equal((invalid as { success: boolean }).success, false);
  assert.equal(requests.some((request) => request.path.startsWith("http")), false);
});

test("connector center connect uses OpenConnector's native API routes", async () => {
  const handlers = new Map<string, (...args: never[]) => Promise<unknown> | unknown>();
  const requests: string[] = [];
  const runtime = {
    getSnapshot: () => ({ state: "ready" as const, baseUrl: "http://127.0.0.1:1234", pid: 1, startedAt: 1, checkedAt: 2, error: null }),
    request: async (path: string) => {
      requests.push(path);
      return new Response(JSON.stringify({ success: true, data: { ok: true } }), { status: 200 });
    },
  };
  registerConnectorCenterIpc((channel, handler) => { handlers.set(String(channel), handler); }, runtime);
  await (handlers.get("connector-center:connect") as unknown as (...args: unknown[]) => Promise<unknown>)({}, { service: "github", authType: "api_key", values: { apiKey: "secret" } });
  assert.deepEqual(requests, ["/api/connections/github"]);
});

test("connector center preserves OpenConnector nested OAuth errors", async () => {
  const handlers = new Map<string, (...args: never[]) => Promise<unknown> | unknown>();
  const runtime = {
    getSnapshot: () => ({ state: "ready" as const, baseUrl: "http://127.0.0.1:1234", pid: 1, startedAt: 1, checkedAt: 2, error: null }),
    request: async () => new Response(JSON.stringify({
      error: { code: "oauth_client_config_required", message: "Configure an OAuth client for figma first." },
    }), { status: 400 }),
  };
  registerConnectorCenterIpc((channel, handler) => { handlers.set(String(channel), handler); }, runtime);
  const response = await (handlers.get("connector-center:connect") as unknown as (...args: unknown[]) => Promise<unknown>)({}, { service: "figma", authType: "oauth2" });
  assert.deepEqual(response, {
    success: false,
    status: 400,
    error: "Configure an OAuth client for figma first.",
  });
});

test("connector center normalizes OpenConnector connection profiles for the Wanta-style account list", async () => {
  const handlers = new Map<string, (...args: never[]) => Promise<unknown> | unknown>();
  const runtime = {
    getSnapshot: () => ({ state: "ready" as const, baseUrl: "http://127.0.0.1:1234", pid: 1, startedAt: 1, checkedAt: 2, error: null }),
    request: async () => new Response(JSON.stringify([
      {
        id: "github:default",
        service: "github",
        connectionName: "default",
        authType: "oauth2",
        configured: true,
        default: true,
        profile: { accountId: "octocat", displayName: "GitHub · octocat", grantedScopes: ["repo"] },
      },
    ]), { status: 200 }),
  };
  registerConnectorCenterIpc((channel, handler) => { handlers.set(String(channel), handler); }, runtime);
  const response = await (handlers.get("connector-center:list-apps") as unknown as (...args: unknown[]) => Promise<unknown>)();
  assert.deepEqual(response, {
    success: true,
    status: 200,
    data: [{
      id: "github:default",
      service: "github",
      status: "active",
      alias: "default",
      authType: "oauth2",
      displayName: "GitHub · octocat",
      accountLabel: "octocat",
      isDefault: true,
      scopes: ["repo"],
    }],
  });
});
