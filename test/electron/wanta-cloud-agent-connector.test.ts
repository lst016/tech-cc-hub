// Contracts copied from Wanta's Link tool tests: team-scoped inventory,
// search -> inspect -> call, exact connection names, and authorization blocks.
import assert from "node:assert/strict";
import test from "node:test";

import { WantaCloudAgentConnector } from "../../src/electron/libs/wanta-cloud/agent-connector.js";
import { getOpenConnectorMcpServer } from "../../src/electron/libs/mcp-tools/openconnector.js";

const context = { teamName: "acme-team", token: "session-token" };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("Wanta Agent connector uses the selected team and Bearer session for inventory", async () => {
  let request: { url: string; init?: RequestInit } | undefined;
  const connector = new WantaCloudAgentConnector({
    resolveContext: async () => context,
    fetch: async (input, init) => {
      request = { url: String(input), init };
      return json({ success: true, data: [{ service: "figma", alias: "work", status: "active" }] });
    },
  });

  assert.deepEqual(await connector.listApps("figma"), [{ service: "figma", alias: "work", status: "active" }]);
  assert.equal(request?.url, "https://connector.oomol.com/v1/apps");
  const headers = new Headers(request?.init?.headers);
  assert.equal(headers.get("authorization"), "Bearer session-token");
  assert.equal(headers.get("x-oo-organization-name"), "acme-team");
});

test("Wanta action search reports active-workspace authorization without leaking schemas", async () => {
  const connector = new WantaCloudAgentConnector({
    resolveContext: async () => context,
    fetch: async (input) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname === "/v1/actions/search") {
        return json({ success: true, data: [{
          service: "figma",
          name: "get_current_user",
          description: "Get current user",
          inputSchema: { type: "object" },
          outputSchema: { type: "object" },
        }] });
      }
      if (pathname === "/v1/apps") {
        return json({ success: true, data: [{ service: "figma", alias: "work", status: "active" }] });
      }
      return json({ success: true, data: [{ service: "figma", authTypes: ["oauth2"] }] });
    },
  });

  assert.deepEqual(await connector.searchActions("current Figma user"), [{
    service: "figma",
    name: "get_current_user",
    description: "Get current user",
    authenticated: true,
    authenticatedReliable: true,
    noAuthReady: false,
  }]);
});

test("Wanta action inspection and execution preserve the cloud Connector contract", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const connector = new WantaCloudAgentConnector({
    resolveContext: async () => context,
    fetch: async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/v1/apps")) {
        return json({ success: true, data: [{ service: "figma", alias: "work", status: "active" }] });
      }
      if (init?.method === "POST") return json({ success: true, data: { id: "user-1" } });
      return json({ success: true, data: { id: "figma.get_current_user", inputSchema: { type: "object" } } });
    },
  });

  assert.deepEqual(await connector.inspectActions(["figma.get_current_user"]), {
    id: "figma.get_current_user",
    inputSchema: { type: "object" },
  });
  assert.deepEqual(await connector.callAction({
    service: "figma",
    action: "get_current_user",
    params: {},
    connectionName: "work",
  }), { id: "user-1" });
  const call = requests.find((request) => request.init?.method === "POST");
  assert.equal(call?.url, "https://connector.oomol.com/v1/actions/figma.get_current_user");
  assert.deepEqual(JSON.parse(String(call?.init?.body)), { input: {}, connectionName: "work" });
});

test("Wanta action execution selects the active default connection", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const connector = new WantaCloudAgentConnector({
    resolveContext: async () => context,
    fetch: async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/v1/apps")) {
        return json({ success: true, data: [
          { service: "figma", alias: "4845", status: "reauth_required" },
          { service: "figma", alias: "4845-3", status: "active", isDefault: true },
          { service: "figma", alias: "4845-4", status: "active" },
        ] });
      }
      return json({ success: true, data: { id: "user-1" } });
    },
  });

  assert.deepEqual(await connector.callAction({
    service: "figma",
    action: "get_current_user",
    params: {},
  }), { id: "user-1" });

  const call = requests.find((request) => request.init?.method === "POST");
  assert.deepEqual(JSON.parse(String(call?.init?.body)), {
    input: {},
    connectionName: "4845-3",
  });
});

test("Wanta authorization blocks become authoritative chat outcomes", async () => {
  const connector = new WantaCloudAgentConnector({
    resolveContext: async () => context,
    fetch: async () => json({
      success: false,
      message: "figma connection expired",
      errorCode: "credential_expired",
      data: { status: 403 },
    }, 409),
  });

  assert.deepEqual(await connector.callAction({ service: "figma", action: "get_current_user" }), {
    status: "authorization_required",
    service: "figma",
    action: "get_current_user",
    displayName: "figma",
    authUrl: "https://console.oomol.com/app-connections?provider=figma",
    errorCode: "credential_expired",
    message: "figma connection expired",
  });
});

test("the chat MCP routes connected-account inventory to Wanta cloud", async () => {
  const server = getOpenConnectorMcpServer({
    wantaCloudConnector: {
      isAvailable: async () => true,
      listApps: async () => [{ service: "figma", alias: "4845", status: "active" }],
      searchActions: async () => [],
      inspectActions: async () => ({}),
      callAction: async () => ({}),
    },
  });
  const instance = server.instance as unknown as {
    _registeredTools: Record<string, {
      handler: (args: Record<string, unknown>, extra: unknown) => Promise<{
        isError?: boolean;
        content: Array<{ type: string; text?: string }>;
      }>;
    }>;
  };
  const result = await instance._registeredTools.openconnector_list_apps?.handler({ service: "figma" }, {});
  assert.ok(result);
  assert.equal(result.isError, false);
  const payload = JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
  assert.equal(payload.backend, "openconnector-cloud");
  assert.deepEqual(payload.output, [{ service: "figma", alias: "4845", status: "active" }]);
});

test("the chat MCP requires an OpenConnector cloud session", async () => {
  const server = getOpenConnectorMcpServer({
    wantaCloudConnector: {
      isAvailable: async () => false,
      listApps: async () => [],
      searchActions: async () => [],
      inspectActions: async () => ({}),
      callAction: async () => ({}),
    },
  });
  const instance = server.instance as unknown as {
    _registeredTools: Record<string, {
      handler: (args: Record<string, unknown>, extra: unknown) => Promise<{
        isError?: boolean;
        content: Array<{ type: string; text?: string }>;
      }>;
    }>;
  };
  const result = await instance._registeredTools.openconnector_list_apps?.handler({}, {});
  assert.ok(result);
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /请先登录 OpenConnector 云端工作区/);
});
